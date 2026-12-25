# FX Desk Monitor

Previous-day rates, traded volume and liquidity for 50 currencies, against EUR or USD. A second page has a globe you can spin to see each country's currency. The look is inspired by trading terminals: black, amber and a fixed-width font. It is a small static website that works on a computer and a phone, with no server, no API keys and no running costs.

## Put it online

1. Create an empty **public** repository on GitHub. GitHub Pages needs a paid plan for private ones.
2. Push this folder to its `main` branch.
3. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
4. Open **Actions → Update data and publish → Run workflow**.

The site appears at `https://<your-username>.github.io/<repository>/` and refreshes itself twice each business day. On an iPhone, open it in Safari and choose **Share → Add to Home Screen**.

## Run it locally

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. To refresh the data (needs Python 3.9+ and curl):

```bash
python3 scripts/update_data.py
```

## Where the numbers come from

| In the app | Source | Updated |
|---|---|---|
| Rates, 1-day change, volatility | [European Central Bank reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html); currencies the ECB does not cover from [Frankfurter](https://frankfurter.dev), which relays central-bank data | Each business day |
| Currency volume, liquidity level | [BIS Triennial Survey, April 2025](https://www.bis.org/publications/commentary-otc-derivatives/statistics-rpfx25-fx-annex.pdf), Tables 2 to 4, and its [commentary](https://www.bis.org/publications/202509-commentary-otc-derivatives.pdf), Tables 4 and 5 | Every three years |
| Last session's activity | [DTCC public swap data repository](https://pddata.dtcc.com/ppd/), CFTC FX reports | Each business day |

### Limits worth knowing

- **FX has no central exchange, so nobody publishes total daily volume for free.** The BIS survey gives the true size of each market but is a snapshot. The DTCC data is daily but covers only options and forwards reported under US rules, mostly non-deliverable forwards for restricted currencies. Large trades are capped.
- BIS publishes volume for 38 of the 50 currencies. The other 12 (QAR, KWD, EGP, MAD, TND, RSD, UAH, ISK, KZT, VND, NGN, PKR) were picked for relevance to a European desk and show no volume or liquidity level. Smaller currencies use figures BIS rounds to $1bn.
- Many smaller currencies have too few reported trades to say whether a session was busy.
- ECB rates are a fixing at about 14:15 Frankfurt time, not a New York close.
- Liquidity levels are cut-offs on daily turnover against the US dollar: $500bn, $200bn and $100bn, plus "very low" for a total under $25bn. They were chosen for this project and are not an industry standard.
- The globe shows legal-tender currencies for 236 countries and territories. For currencies outside the 50 it shows one indicative rate, which can differ from the street rate and, for a few pegged currencies, slightly from the peg. Borders are simplified.
- Bid/ask spreads are not included, because there is no free official source.

### How activity is calculated

New trades only. Cancelled reports are removed, each trade is sized by the smaller of its two legs in USD, and single records above $1bn are dropped as errors. "Usual" is the median of the previous 20 sessions. Below 70% is quiet and above 130% is busy.

## Files

- `index.html`, `app.js`: the currency list
- `globe.html`, `globe.js`: the globe
- `common.js`, `styles.css`: shared by both pages
- `data/countries.json`: currency of each country, from Unicode CLDR
- `assets/`: flags, borders and map libraries, with licences in `THIRD_PARTY_LICENSES.txt`
- `data/reference.json`: BIS figures and notes, edited by hand
- `data/market.json`: rates and activity, written by the script
- `scripts/update_data.py`: daily refresh
- `.github/workflows/update.yml`: schedule and publishing

Run the tests with `python3 -m unittest discover -s tests`.

## Disclaimer

For information and learning only. Not investment advice, and not for quoting or dealing. This is a personal project with no link to any bank. Code is under the MIT licence, and the bundled flags, map data and libraries keep their own open-source licences; the data belongs to its sources and is subject to their terms.
