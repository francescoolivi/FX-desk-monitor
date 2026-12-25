"use strict";
const $ = (s) => document.querySelector(s);
const SVG = "http://www.w3.org/2000/svg";
const TIERS = [[500e3, 5, "Very high"], [200e3, 4, "High"], [100e3, 3, "Medium"], [0, 2, "Lower"]];
const VERY_LOW = 25e3;                               // total turnover, all pairs
const QUOTED_FIRST = ["EUR", "GBP", "AUD", "NZD"];   // market convention: GBP/USD, not USD/GBP
const DECIMALS = { JPY: 2, KRW: 2, INR: 2, TWD: 3, CZK: 3 };
const MIN_TRADES = 30;                               // below this, "normal" is too noisy to show
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let ref, market, dates, sessions;
let base = store.get("base") === "USD" ? "USD" : "EUR";
let range = 65, open = null;

/* ---------- small helpers ---------- */
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k.startsWith("on") ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v);
  n.append(...kids.filter((k) => k != null));
  return n;
}
function svg(tag, attrs = {}, text) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}
const fixed = (x, d) => x.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (m) => m >= 1e6 ? `$${fixed(m / 1e6, 2)}tn` : m >= 1e4 ? `$${fixed(m / 1e3, 0)}bn` : m >= 1e3 ? `$${fixed(m / 1e3, 1)}bn` : m >= 1 || !m ? `$${fixed(m, 0)}m` : "under $1m";
const pct = (x, d = 2) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${fixed(Math.abs(x), d)}%`;
const day = (iso, opts = { day: "numeric", month: "short" }) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// Currency codes start with the country code, and EUR gives the EU flag.
const flag = (code, size = "") => el("img", { class: `flag ${size}`, src: `assets/flags/${code.slice(0, 2).toLowerCase()}.svg`, alt: "", width: 40, height: 30, loading: "lazy" });
const dir = (x) => (x > 0 ? "up" : x < 0 ? "down" : "");

/* ---------- numbers ---------- */
function build(c) {
  const inverse = base === "USD" && QUOTED_FIRST.includes(c.code);
  const series = dates.filter((d) => market.rates[d][c.code]).map((d) => {
    const perBase = market.rates[d][c.code] / market.rates[d][base];
    return { d, v: inverse ? 1 / perBase : perBase };
  });
  const last = series.at(-1).v, change = Math.round((last / series.at(-2).v - 1) * 1e4) / 100;
  const rets = series.slice(-21).map((p, i, a) => (i ? Math.log(p.v / a[i - 1].v) : null)).slice(1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1) * 252) * 100;

  // The EUR/USD row uses the pair itself; every other row uses the currency against all others.
  const key = c.code === "USD" || c.code === "EUR" ? "EURUSD" : c.code;
  const activity = sessions.map((d) => ({ d, v: market.activity[d][key][0], n: market.activity[d][key][1] }));
  const prior = activity.slice(-21, -1), now = activity.at(-1);
  const enough = prior.length >= 10 && median(prior.map((p) => p.n)) >= MIN_TRADES;
  const normal = enough ? median(prior.map((p) => p.v)) : null;
  const depth = key === "EURUSD" ? c.vsUSD ?? c.vsEUR : c.vsUSD;
  // Where BIS gives no dollar pair, the total is a ceiling for it, and always lands in the lowest tiers.
  const [, level, tier] = c.total == null ? [0, 0, "Not published"] : c.total < VERY_LOW ? [0, 1, "Very low"] : TIERS.find(([min]) => (depth ?? c.total) >= min);
  return {
    ...c, key, series, last, change, vol, activity, now, normal, depth, level, tier,
    pair: inverse ? `${c.code}/${base}` : `${base}/${c.code}`,
    dp: DECIMALS[c.code] ?? (last >= 1e4 ? 0 : last >= 100 ? 2 : last >= 30 ? 3 : 4),
    strength: inverse ? change : -change,
    direct: base === "EUR" ? c.vsEUR : c.vsUSD,
    ratio: normal ? now.v / normal : null,
  };
}
const mood = (r) => (r == null ? "Too few trades" : `${r < 0.7 ? "Quiet" : r > 1.3 ? "Busy" : "Normal"}: ${fixed(r * 100, 0)}% of usual`);

const dots = (n) => el("span", { class: "dots", "aria-hidden": "true" }, ...[1, 2, 3, 4, 5].map((i) => el("i", i <= n ? { class: "on" } : {})));

// At least 0.4% tall, so a pegged currency looks flat instead of jumpy.
function extent(vs) {
  const lo = Math.min(...vs), hi = Math.max(...vs), extra = Math.max(0, hi * 0.004 - (hi - lo)) / 2;
  return [lo - extra, hi + extra];
}
function spark(pts) {
  const w = 96, h = 28, vs = pts.map((p) => p.v), [lo, hi] = extent(vs), span = hi - lo;
  const s = svg("svg", { class: "spark", width: "100%", height: h, viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: "none", "aria-hidden": "true", style: "max-width:120px" });
  s.append(svg("path", { d: "M" + pts.map((p, i) => `${(i / (pts.length - 1) * w).toFixed(1)},${(h - 2 - (p.v - lo) / span * (h - 4)).toFixed(1)}`).join("L"), fill: "none", stroke: "var(--mark)", "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }));
  return s;
}

/* ---------- detail view ---------- */
function show(c) {
  open = c;
  const fact = (k, v) => el("div", {}, el("dt", {}, k), el("dd", {}, v));
  const year = c.series.map((p) => p.v);
  const line = el("div", { class: "chart" }), bars = el("div", { class: "chart" });
  const seg = el("fieldset", { class: "seg" }, el("legend", { class: "sr" }, "Period"),
    ...[[22, "1M"], [65, "3M"], [262, "1Y"]].map(([n, t]) => {
      const i = el("input", { type: "radio", name: "range", value: n, onchange: () => { range = n; lineChart(line, c); } });
      i.checked = n === range;
      return el("label", {}, i, el("span", {}, t));
    }));
  const isEurUsd = c.key === "EURUSD";
  const spot = isEurUsd ? c.vsUSDspot ?? c.vsEURspot : c.vsUSDspot;
  $("#d-body").replaceChildren(
    el("div", { class: "d-head" },
      el("div", { class: "who" }, flag(c.code, "large"), el("div", {}, el("h2", { id: "d-title" }, c.name), el("span", { class: "muted" }, c.pair))),
      el("button", { class: "close", type: "button", onclick: () => $("#detail").close() }, "Close")),
    el("p", { class: "big n" }, fixed(c.last, c.dp), el("small", { class: dir(c.change) }, `${pct(c.change)} on the day`)),
    el("p", { class: "note" }, c.note),
    seg, line,
    el("h3", {}, "How much it trades"),
    el("dl", { class: "facts" },
      fact("All pairs, per day", c.total ? money(c.total) : "Not published"),
      fact("Liquidity", c.tier),
      isEurUsd ? fact("EUR/USD, per day", money(c.depth)) : fact("Against USD", c.vsUSD ? money(c.vsUSD) : "Not published"),
      isEurUsd ? null : fact("Against EUR", c.vsEUR ? money(c.vsEUR) : "Not published"),
      spot ? fact(isEurUsd ? "Spot share" : "Spot share of USD pair", `${fixed(spot / c.depth * 100, 0)}%`) : null,
      fact("Volatility, 20 days", `${fixed(c.vol, 1)}% a year`),
      fact("1-year low", fixed(Math.min(...year), c.dp)),
      fact("1-year high", fixed(Math.max(...year), c.dp))),
    el("h3", {}, `Reported activity, last ${Math.min(60, c.activity.length)} sessions`),
    el("p", { class: "sub" }, `${isEurUsd ? "EUR/USD" : c.code + " against all currencies"}, options and forwards reported to DTCC.${c.normal ? ` Dashed line: usual level, ${money(c.normal)}.` : ""}`),
    bars,
    el("details", {}, el("summary", {}, "Last 10 sessions as a table"),
      el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Date"), el("th", { class: "num" }, "Rate"), el("th", { class: "num" }, "Reported"), el("th", { class: "num" }, "Trades"))),
        el("tbody", {}, ...c.activity.slice(-10).reverse().map((a) => {
          const r = c.series.find((p) => p.d === a.d);
          return el("tr", {}, el("td", {}, day(a.d)), el("td", { class: "num" }, r ? fixed(r.v, c.dp) : "–"), el("td", { class: "num" }, money(a.v)), el("td", { class: "num" }, fixed(a.n, 0)));
        })))),
  );
  const dlg = $("#detail");
  if (!dlg.open) { dlg.showModal(); document.body.style.overflow = "hidden"; dlg.scrollTop = 0; }
  lineChart(line, c);
  barChart(bars, c);
}

function ticks(lo, hi, n) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(v);
  return out;
}
function frame(box, h, label) {
  const w = box.clientWidth, s = svg("svg", { height: h, viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": label });
  box.replaceChildren(s);
  return [s, w];
}
function lineChart(box, c) {
  const pts = c.series.slice(-range), H = 220, B = 24, R = 62;
  const [s, W] = frame(box, H, `${c.pair} over ${pts.length} days, latest ${fixed(c.last, c.dp)}`);
  const [lo, hi] = extent(pts.map((p) => p.v)), pad = (hi - lo) * 0.06;
  const x = (i) => i / (pts.length - 1) * (W - R), y = (v) => 6 + (hi + pad - v) / (hi - lo + 2 * pad) * (H - B - 6);
  for (const t of ticks(lo - pad, hi + pad, 4)) s.append(svg("line", { class: "gridline", x1: 0, x2: W - R, y1: y(t), y2: y(t) }), svg("text", { x: W - R + 8, y: y(t) + 4 }, fixed(t, c.dp)));
  dateLabels(s, pts, x, W - R, H);
  s.append(svg("path", { d: "M" + pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("L"), fill: "none", stroke: "var(--mark)", "stroke-width": 2, "stroke-linejoin": "round" }));
  const cross = svg("line", { class: "cross", y1: 0, y2: H - B, visibility: "hidden" }), dot = svg("circle", { r: 4.5, fill: "var(--mark)", stroke: "var(--bg)", "stroke-width": 2, visibility: "hidden" });
  s.append(cross, dot);
  hover(box, (px) => {
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(px / (W - R) * (pts.length - 1))));
    cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i));
    dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(pts[i].v));
    [cross, dot].forEach((n) => n.setAttribute("visibility", "visible"));
    return [fixed(pts[i].v, c.dp), day(pts[i].d, { day: "numeric", month: "short", year: "numeric" })];
  }, () => [cross, dot].forEach((n) => n.setAttribute("visibility", "hidden")));
}
function barChart(box, c) {
  const pts = c.activity.slice(-60), H = 160, B = 24, R = 62;
  const [s, W] = frame(box, H, `Reported activity for ${c.code}, latest ${money(c.now.v)}`);
  const hi = Math.max(...pts.map((p) => p.v), 1), slot = (W - R) / pts.length, y = (v) => 6 + (1 - v / hi) * (H - B - 6);
  for (const t of ticks(0, hi, 3)) s.append(svg("line", { class: "gridline", x1: 0, x2: W - R, y1: y(t), y2: y(t) }), svg("text", { x: W - R + 8, y: y(t) + 4 }, t ? money(t) : "0"));
  dateLabels(s, pts, (i) => slot * (i + 0.5), W - R, H);
  const rects = pts.map((p, i) => {
    const w = Math.max(1, slot - 2), h = H - B - y(p.v), r = Math.min(w / 2, 3, h);
    const n = svg("path", { fill: "var(--mark)", d: `M${slot * i + 1},${H - B}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z` });
    s.append(n);
    return n;
  });
  if (c.normal) s.append(svg("line", { x1: 0, x2: W - R, y1: y(c.normal), y2: y(c.normal), stroke: "var(--ink)", "stroke-dasharray": "4 4" }));
  const reset = () => rects.forEach((n) => n.removeAttribute("opacity"));
  hover(box, (px) => {
    const i = Math.max(0, Math.min(pts.length - 1, Math.floor(px / slot)));
    rects.forEach((n, j) => (j === i ? n.removeAttribute("opacity") : n.setAttribute("opacity", 0.45)));
    return [money(pts[i].v), `${day(pts[i].d)}, ${fixed(pts[i].n, 0)} trades`];
  }, reset);
}
function dateLabels(s, pts, x, w, H) {
  const n = Math.min(4, Math.floor(w / 80));
  for (let k = 0; k < n; k++) {
    const i = Math.round(k / (n - 1) * (pts.length - 1));
    s.append(svg("text", { x: x(i), y: H - 6, "text-anchor": k === 0 ? "start" : k === n - 1 ? "end" : "middle" }, day(pts[i].d, pts.length > 120 ? { month: "short", year: "2-digit" } : undefined)));
  }
}
function placeTip(x, y) {
  const tip = $("#tip");
  tip.hidden = false;
  tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, x - tip.offsetWidth / 2)) + "px";
  tip.style.top = Math.max(8, y) + "px";
}
function hover(box, at, leave) {
  const tip = $("#tip");
  box.onpointermove = box.onpointerdown = (e) => {
    const [v, label] = at(e.clientX - box.getBoundingClientRect().left);
    tip.replaceChildren(el("b", {}, v), label);
    $("#detail").append(tip);          // must sit inside the dialog to be above it
    placeTip(e.clientX, box.getBoundingClientRect().top - 22);
  };
  box.onpointerleave = box.onpointercancel = () => { tip.hidden = true; leave(); };
}

/* ---------- start ---------- */
async function loadData(...more) {
  try {
    const [r, m, ...rest] = await Promise.all(["data/reference.json", "data/market.json", ...more].map(async (u) => {
      const res = await fetch(u, { cache: "no-cache" });
      if (!res.ok) throw new Error(`${u}: ${res.status}`);
      return res.json();
    }));
    ref = r; market = m;
    dates = Object.keys(market.rates);
    sessions = Object.keys(market.activity);
    return rest;
  } catch (e) {
    console.error(e);
    $("#asof").textContent = "The data could not be loaded. Check your connection and reload the page.";
    return null;
  }
}
function setUpPage(render) {
  const long = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
  $("#asof").textContent = dates.at(-1) === sessions.at(-1) ? `Data for ${day(dates.at(-1), long)}`
    : `Rates: ${day(dates.at(-1), long)}. Activity: ${day(sessions.at(-1), long)}.`;
  const age = Math.floor((Date.now() - new Date(dates.at(-1) + "T15:00:00Z")) / 864e5);
  if (age > 5) { $("#stale").textContent = `These rates are ${age} days old. The daily update may have stopped.`; $("#stale").hidden = false; }
  $(`#base input[value=${base}]`).checked = true;
  $("#base").addEventListener("change", (e) => { base = e.target.value; store.set("base", base); render(); });
  const dlg = $("#detail");
  dlg.addEventListener("close", () => { open = null; $("#tip").hidden = true; document.body.style.overflow = ""; });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  let width = innerWidth;
  addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; if (open) show(open); } });
  render();
}
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
