"""ETF P/L web app server (stdlib only).

Run:  python server.py   then open http://localhost:8000
"""
import json
import os
import re
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

PORT = 8000
ROOT = os.path.dirname(os.path.abspath(__file__))

# period -> (yahoo range, yahoo interval)
PERIODS = {
    "1d": ("1d", "5m"),
    "1w": ("5d", "30m"),
    "1m": ("1mo", "1d"),
    "3m": ("3mo", "1d"),
    "6m": ("6mo", "1d"),
    "1y": ("1y", "1d"),
}


def fetch_prices(ticker, period):
    rng, interval = PERIODS[period]
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}.AX"
           f"?range={rng}&interval={interval}")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.load(resp)
    result = data["chart"]["result"][0]
    ts = result.get("timestamp") or []
    closes = result["indicators"]["quote"][0].get("close") or []
    points = [[t, c] for t, c in zip(ts, closes) if c is not None]
    meta = result["meta"]
    return {"ticker": ticker, "points": points,
            "last": meta.get("regularMarketPrice"),
            # last close before the period began (e.g. yesterday's close for 1d)
            "prevClose": meta.get("chartPreviousClose")}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path != "/api/prices":
            return super().do_GET()
        qs = parse_qs(url.query)
        ticker = qs.get("ticker", [""])[0].upper().strip()
        period = qs.get("period", ["1m"])[0]
        if not re.fullmatch(r"[A-Z0-9]{1,6}", ticker) or period not in PERIODS:
            return self._json(400, {"error": "invalid ticker or period"})
        try:
            self._json(200, fetch_prices(ticker, period))
        except Exception as e:  # network / unknown ticker
            self._json(502, {"error": f"{ticker}: {e}"})

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    print(f"Serving on http://localhost:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
