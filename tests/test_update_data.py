import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import update_data as u

RATES = {"EUR": 1.0, "USD": 1.10, "JPY": 165.0}


def trade(id_, c1, a1, c2, a2, action="NEWT", event="TRAD", original=""):
    return {"Dissemination Identifier": id_, "Original Dissemination Identifier": original,
            "Action type": action, "Event type": event,
            "Notional currency-Leg 1": c1, "Notional amount-Leg 1": a1,
            "Notional currency-Leg 2": c2, "Notional amount-Leg 2": a2}


class Aggregate(unittest.TestCase):
    def run_rows(self, *rows):
        return u.aggregate(rows, RATES, ["USD", "EUR", "JPY"])

    def test_counts_both_currencies_and_pair(self):
        t = self.run_rows(trade("1", "EUR", "10,000,000", "USD", "11,000,000"))
        self.assertEqual(t, {"USD": [11.0, 1], "EUR": [11.0, 1], "JPY": [0, 0], "EURUSD": [11.0, 1]})

    def test_placeholder_leg_is_ignored(self):
        t = self.run_rows(trade("1", "EUR", "6,000,000", "USD", "99,999,999,999,999,999,999.99999"))
        self.assertEqual(t["EURUSD"], [6.6, 1])

    def test_absurd_trade_is_dropped(self):
        self.assertEqual(self.run_rows(trade("1", "USD", "5,000,000,000", "", ""))["USD"], [0, 0])

    def test_capped_size_is_read(self):
        self.assertEqual(self.run_rows(trade("1", "USD", "330,000,000+", "", ""))["USD"], [330.0, 1])

    def test_cancelled_and_non_trade_rows_are_excluded(self):
        t = self.run_rows(
            trade("1", "USD", "1,000,000", "JPY", "150,000,000"),
            trade("2", "USD", "1,000,000", "JPY", "150,000,000", action="EROR", original="1"),
            trade("3", "USD", "1,000,000", "JPY", "150,000,000", action="TERM", event="ETRM"))
        self.assertEqual(t["JPY"], [0, 0])


class Ecb(unittest.TestCase):
    def test_missing_values_are_skipped(self):
        out = u.parse_ecb([{"Date": "2026-01-02", "USD": "1.1", "JPY": "N/A"}], ["USD", "JPY", "TWD"])
        self.assertEqual(out, {"2026-01-02": {"USD": 1.1}})

    def test_weekend_uses_previous_rates(self):
        self.assertEqual(u.rates_on({"2026-01-02": 1, "2026-01-05": 2}, "2026-01-04"), 1)


if __name__ == "__main__":
    unittest.main()
