// Cloudflare Worker: Yahoo Finance price proxy for the ASX ETF P/L tracker.
// Same contract as server.py's /api/prices:  GET /api/prices?ticker=VAS&period=1m
// Deploy: Cloudflare dashboard -> Workers & Pages -> Create Worker -> paste this file -> Deploy.

const ALLOWED_ORIGINS = [
  "https://hchahine.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
];

const PERIODS = {
  "1d": ["1d", "5m"],
  "1w": ["5d", "30m"],
  "1m": ["1mo", "1d"],
  "3m": ["3mo", "1d"],
  "6m": ["6mo", "1d"],
  "1y": ["1y", "1d"],
};

function cors(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return { "Access-Control-Allow-Origin": allow, "Vary": "Origin" };
}

function json(code, obj, origin, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status: code,
    headers: { "Content-Type": "application/json", ...cors(origin), ...extra },
  });
}

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: { ...cors(origin), "Access-Control-Allow-Methods": "GET" } });
    }
    const url = new URL(request.url);
    if (url.pathname !== "/api/prices") return json(404, { error: "not found" }, origin);
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return json(403, { error: "origin not allowed" }, origin);

    const ticker = (url.searchParams.get("ticker") || "").toUpperCase().trim();
    const period = url.searchParams.get("period") || "1m";
    if (!/^[A-Z0-9]{1,6}$/.test(ticker) || !PERIODS[period]) {
      return json(400, { error: "invalid ticker or period" }, origin);
    }
    const [range, interval] = PERIODS[period];
    const yUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}.AX?range=${range}&interval=${interval}`;
    try {
      const r = await fetch(yUrl, { headers: { "User-Agent": "Mozilla/5.0" }, cf: { cacheTtl: 60 } });
      if (!r.ok) return json(502, { error: `${ticker}: Yahoo returned ${r.status}` }, origin);
      const data = await r.json();
      const result = data.chart.result[0];
      const ts = result.timestamp || [];
      const closes = result.indicators.quote[0].close || [];
      const points = ts.map((t, i) => [t, closes[i]]).filter(p => p[1] != null);
      return json(200, { ticker, points, last: result.meta.regularMarketPrice,
        prevClose: result.meta.chartPreviousClose ?? null }, origin,
        { "Cache-Control": "public, max-age=60" });
    } catch (e) {
      return json(502, { error: `${ticker}: ${e.message}` }, origin);
    }
  },
};
