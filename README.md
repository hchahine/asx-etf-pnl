# ASX ETF P/L Tracker

Browser-based profit/loss tracker for up to 10 ASX-listed ETFs.

## Run

```powershell
python server.py
```

Open http://localhost:8000. Requires Python 3 only (standard library); Chart.js and fonts load from CDNs.

## Features

- Add/delete up to 10 holdings (ticker, average buy price, shares)
- Select any combination of tickers; view per ETF or as one combined P/L line
- Periods: Day, Week, Month, 3 Months, 6 Months, Year
- Position summary with cost, value, total P/L and P/L change in the period
- Collapsible panels
- Holdings and layout saved in the browser's localStorage

## Files

- `server.py` – static file server plus `/api/prices` proxy to Yahoo Finance (`<TICKER>.AX`)
- `index.html` – page layout
- `app.js` – UI logic, chart and summary
- `style.css` – dark finance theme

## Notes

- Prices come from Yahoo Finance's unofficial API (delayed ~20 min).
- P/L excludes fees, dividends and brokerage.
