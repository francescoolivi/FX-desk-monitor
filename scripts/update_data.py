#!/usr/bin/env python3
"""Refresh data/market.json. Needs only Python 3.9+ and curl.

  python3 scripts/update_data.py               normal daily run
  python3 scripts/update_data.py --sessions 60 also backfill missing activity days

Rates:    ECB euro reference rates; Frankfurter (central-bank data) for currencies the ECB does not cover
Activity: DTCC public swap data repository, CFTC cumulative FX reports
"""
import argparse
import csv
import datetime as dt
import io
import json
import pathlib
import subprocess
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "market.json"
ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip"
OTHER = "https://api.frankfurter.dev/v2/rates?base={}&quotes={}&from={}"
# Fetched against EUR; all others against USD, so that pegs stay flat.
EURO_LINKED = {"RSD", "XOF", "XAF", "XPF", "KMF", "BAM", "CVE", "MKD", "STN"}
DTCC = "https://pddata.dtcc.com/ppd/api/report/cumulative/cftc/CFTC_CUMULATIVE_FOREX_{}.zip"
KEEP_RATES = 262       # about one year of business days
KEEP_ACTIVITY = 120
MAX_TRADE_USD = 1e9    # larger single records are placeholders or typing errors


def codes():
    ref = json.loads((ROOT / "data" / "reference.json").read_text("utf-8"))
    return [c["code"] for c in ref["currencies"]]


def fetch(url):
    """Download with curl, which uses the system's certificate store. None if there is no such file."""
    p = subprocess.run(["curl", "-sSL", "--max-time", "90", "--retry", "2", "-A", "Mozilla/5.0 (fx-desk-monitor)",
                        "-w", "%{stderr}%{http_code}", url], capture_output=True)
    status = p.stderr.decode(errors="replace").strip()
    if p.returncode == 0 and status.endswith("200"):
        return p.stdout
    if p.returncode == 0 and status[-3:] in ("403", "404"):
        return None                    # DTCC: no report for that date
    raise RuntimeError(f"{url}: {status}")


def rows_from_zip(blob):
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        with z.open(z.namelist()[0]) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))


def number(text):
    try:
        return float((text or "").replace(",", "").replace("+", "")) or None
    except ValueError:
        return None


def parse_ecb(rows, wanted):
    """-> {date: {ccy: units per EUR}}, newest KEEP_RATES dates."""
    out = {}
    for row in rows:
        out[row["Date"]] = {c: float(row[c]) for c in wanted
                            if row.get(c) and row[c] != "N/A"}
        if len(out) == KEEP_RATES:     # file is newest first
            break
    return out


def add_other(rates, missing):
    """Fill in currencies the ECB does not publish, on the dates already in rates."""
    for base, group in (("USD", missing - EURO_LINKED), ("EUR", missing & EURO_LINKED)):
        if not group:
            continue
        try:
            for r in json.loads(fetch(OTHER.format(base, ",".join(sorted(group)), min(rates))) or b"[]"):
                if r["date"] in rates:
                    rates[r["date"]][r["quote"]] = float(f"{r['rate'] * rates[r['date']][base]:.6g}")
        except Exception as e:         # must not block the ECB currencies
            print(f"warning: {sorted(group)} not updated: {e}", file=sys.stderr)


def world_rates(rates, wanted, old):
    """Latest rate only, for the globe: every other national currency, in units per EUR."""
    names = json.loads((ROOT / "data" / "countries.json").read_text("utf-8"))["names"]
    day = max(rates)
    latest = {day: {b: rates[day][b] for b in ("USD", "EUR")}}
    add_other(latest, set(names) - set(wanted))
    found = {c: v for c, v in sorted(latest[day].items()) if c in names}
    return {"date": day, "rates": found} if found else old


def update_rates(wanted):
    blob = fetch(ECB)
    if not blob:
        raise RuntimeError("ECB file not available")
    rates = parse_ecb(rows_from_zip(blob), wanted)
    for day in rates.values():
        day["EUR"] = 1.0
    add_other(rates, set(wanted) - set(rates[max(rates)]))
    return dict(sorted(rates.items()))


def trade_usd(row, usd_per):
    """USD size of one trade: the smaller leg, None if unusable."""
    legs = []
    for n in "12":
        rate = usd_per.get(row[f"Notional currency-Leg {n}"])
        amount = number(row[f"Notional amount-Leg {n}"])
        if rate and amount and amount > 0:
            legs.append(amount * rate)
    size = min(legs, default=None)
    return size if size and size <= MAX_TRADE_USD else None


def aggregate(rows, eur_rates, wanted):
    """-> {ccy: [USD million, trades]} plus the EURUSD pair, new trades only."""
    usd_per = {c: eur_rates["USD"] / r for c, r in eur_rates.items()}
    rows = list(rows)
    cancelled = {r["Original Dissemination Identifier"] for r in rows if r["Action type"] == "EROR"}
    totals = {k: [0.0, 0] for k in [*wanted, "EURUSD"]}
    for r in rows:
        if r["Action type"] != "NEWT" or r["Event type"] != "TRAD":
            continue
        if r["Dissemination Identifier"] in cancelled:
            continue
        size = trade_usd(r, usd_per)
        if size is None:
            continue
        pair = {r["Notional currency-Leg 1"], r["Notional currency-Leg 2"]}
        keys = [c for c in pair if c in totals]
        if pair == {"EUR", "USD"}:
            keys.append("EURUSD")
        for k in keys:
            totals[k][0] += size / 1e6
            totals[k][1] += 1
    return {k: [round(v, 1), n] for k, (v, n) in totals.items()}


def rates_on(rates, day):
    earlier = [d for d in rates if d <= day]
    return rates[max(earlier)] if earlier else None


def activity_on(day, eur_rates, wanted):
    try:
        blob = fetch(DTCC.format(day.replace("-", "_")))
        return aggregate(rows_from_zip(blob), eur_rates, wanted) if blob else None
    except Exception as e:
        print(f"warning: DTCC {day} skipped: {e}", file=sys.stderr)
        return None


def update_activity(old, rates, wanted, sessions, today):
    days, d = [], today
    while len(days) < sessions:
        d -= dt.timedelta(days=1)       # never today: the report is still filling up
        if d.weekday() < 5:
            days.append(d.isoformat())
    # Fetch days that are missing, or were stored before a currency was added.
    todo = [d for d in days if set(wanted) - set(old.get(d, ())) and rates_on(rates, d)]

    with ProcessPoolExecutor(4) as pool:
        done = pool.map(activity_on, todo, [rates_on(rates, d) for d in todo], [wanted] * len(todo))
        new = {d: v for d, v in zip(todo, done) if v and v["USD"][1]}
    merged = dict(sorted({**old, **new}.items())[-KEEP_ACTIVITY:])
    print(f"activity: {len(new)} new day(s), {len(merged)} stored")
    return merged


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sessions", type=int, default=10, help="weekdays to look back for activity")
    args = ap.parse_args()
    wanted = codes()
    old = json.loads(OUT.read_text("utf-8")) if OUT.exists() else {}
    now = dt.datetime.now(dt.timezone.utc)
    rates = update_rates(wanted)
    activity = update_activity(old.get("activity", {}), rates, wanted, args.sessions, now.date())
    world = world_rates(rates, wanted, old.get("world", {}))
    data = {"rates": rates, "activity": activity, "world": world}
    if data == {k: old.get(k) for k in data}:
        print("nothing new")
        return
    data = {"updated": now.isoformat(timespec="seconds"), **data}
    OUT.write_text(json.dumps(data, separators=(",", ":")) + "\n", "utf-8")
    print(f"rates to {max(rates)}, activity to {max(activity, default='-')}")


if __name__ == "__main__":
    main()
