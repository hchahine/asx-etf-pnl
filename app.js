// Price source: local server.py when on localhost (unless ?remote=1), otherwise the Cloudflare Worker.
const WORKER_URL = "https://asx-etf-prices.hc-electro.workers.dev"; // Cloudflare Worker (worker/worker.js)
const IS_LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const API_BASE = IS_LOCAL && !new URLSearchParams(location.search).has("remote") ? "" : WORKER_URL;

const MAX = 10, STORE = "etfHoldings";
let period = "1d", chart = null;
const tbody = document.querySelector("#holdings tbody");
const saved = JSON.parse(localStorage.getItem(STORE) || "[]");

Chart.defaults.color = "#8b98a9";
Chart.defaults.borderColor = "rgba(255,255,255,0.06)";
Chart.defaults.font.family = "'Inter', 'Segoe UI', sans-serif";

const addBtn = document.getElementById("addRow");

function renumber() {
  [...tbody.rows].forEach((r, i) => r.cells[0].textContent = i + 1);
  addBtn.disabled = tbody.rows.length >= MAX;
  document.getElementById("rowCount").textContent = `${tbody.rows.length} / ${MAX}`;
}

function addRow(h = {}) {
  if (tbody.rows.length >= MAX) return;
  const tr = document.createElement("tr");
  tr.innerHTML = `<td class="idx"></td>
    <td><input type="text" class="t" maxlength="6" placeholder="VAS"></td>
    <td><input type="number" class="p" step="0.0001" min="0" placeholder="0.00"></td>
    <td><input type="number" class="s" step="1" min="0" placeholder="0"></td>
    <td><button class="del" title="Remove holding">&times;</button></td>`;
  tr.querySelector(".t").value = h.ticker || "";
  tr.querySelector(".p").value = h.price ?? "";
  tr.querySelector(".s").value = h.shares ?? "";
  tr.querySelector(".del").onclick = () => {
    tr.remove();
    if (!tbody.rows.length) addRow();
    renumber(); renderTickerList(); refresh();
  };
  tbody.appendChild(tr);
  renumber();
}

const restored = saved.filter(h => h && (h.ticker || h.price || h.shares)).slice(0, MAX);
(restored.length ? restored : [{}]).forEach(addRow);
addBtn.onclick = () => { addRow(); tbody.rows[tbody.rows.length - 1].querySelector(".t").focus(); };

// Export / Import holdings as JSON
document.getElementById("exportBtn").onclick = () => {
  const data = holdings().map(({ ticker, price, shares }) => ({ ticker, price, shares }));
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `etf-holdings-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};
const importFile = document.getElementById("importFile");
document.getElementById("importBtn").onclick = () => importFile.click();
importFile.onchange = async () => {
  const file = importFile.files[0];
  importFile.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data)) throw new Error("expected a list of holdings");
    const rows = data.map(h => ({
      ticker: String(h.ticker || "").trim().toUpperCase().replace(/\.AX$/, ""),
      price: parseFloat(h.price), shares: parseFloat(h.shares),
    })).filter(h => /^[A-Z0-9]{1,6}$/.test(h.ticker) && h.price >= 0 && h.shares > 0);
    if (!rows.length) throw new Error("no valid holdings found");
    if (!confirm(`Replace current holdings with ${Math.min(rows.length, MAX)} imported holding(s)?`)) return;
    tbody.innerHTML = "";
    rows.slice(0, MAX).forEach(addRow);
    firstRender = true;
    renderTickerList(); refresh();
    if (rows.length > MAX) alert(`Only the first ${MAX} holdings were imported.`);
  } catch (e) {
    alert(`Import failed: ${e.message}`);
  }
};

function holdings() {
  return [...tbody.rows].map(r => ({
    ticker: r.querySelector(".t").value.trim().toUpperCase().replace(/\.AX$/, ""),
    price: parseFloat(r.querySelector(".p").value),
    shares: parseFloat(r.querySelector(".s").value),
  })).filter(h => /^[A-Z0-9]{1,6}$/.test(h.ticker) && h.price >= 0 && h.shares > 0);
}

let firstRender = true;
function renderTickerList() {
  const checked = new Set([...document.querySelectorAll("#tickerList input:checked")].map(c => c.value));
  const known = new Set([...document.querySelectorAll("#tickerList input")].map(c => c.value));
  const list = document.getElementById("tickerList");
  list.innerHTML = "";
  holdings().forEach(h => {
    const on = firstRender || checked.has(h.ticker) || !known.has(h.ticker); // new tickers default on
    list.insertAdjacentHTML("beforeend",
      `<label><input type="checkbox" value="${h.ticker}" ${on ? "checked" : ""}> ${h.ticker}</label>`);
  });
  firstRender = false;
  if (!list.children.length) list.textContent = "Enter holdings above.";
}

const fmt = n => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const cls = n => (n >= 0 ? "pos" : "neg");
const cache = {};

function getPrices(ticker) {
  const key = ticker + "|" + period;
  if (!cache[key]) {
    cache[key] = fetch(`${API_BASE}/api/prices?ticker=${encodeURIComponent(ticker)}&period=${period}`)
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; })
      .catch(e => { delete cache[key]; throw e; });
  }
  return cache[key];
}

let seq = 0;
async function refresh() {
  const my = ++seq;
  localStorage.setItem(STORE, JSON.stringify([...tbody.rows].map(r => ({
    ticker: r.querySelector(".t").value, price: r.querySelector(".p").value, shares: r.querySelector(".s").value }))));
  const selected = new Set([...document.querySelectorAll("#tickerList input:checked")].map(c => c.value));
  const hs = holdings().filter(h => selected.has(h.ticker));
  const errors = [];
  const results = await Promise.all(hs.map(h => getPrices(h.ticker).then(d => ({ h, d }))
    .catch(e => { errors.push(e.message); return null; })));
  if (my !== seq) return;
  document.getElementById("error").textContent = errors.join(" | ");
  const ok = results.filter(r => r && r.d.points.length);

  // Union of timestamps; forward-fill each series so they can be summed.
  const times = [...new Set(ok.flatMap(r => r.d.points.map(p => p[0])))].sort((a, b) => a - b);
  const series = ok.map(({ h, d }) => {
    const map = new Map(d.points);
    let last = d.points[0][1];
    return { h, d, pl: times.map(t => { if (map.has(t)) last = map.get(t); return (last - h.price) * h.shares; }) };
  });

  const intraday = period === "1d" || period === "1w";
  const labels = times.map(t => {
    const dt = new Date(t * 1000);
    return intraday ? dt.toLocaleString("en-AU", { weekday: "short", hour: "2-digit", minute: "2-digit" })
                    : dt.toLocaleDateString("en-AU");
  });
  const colors = ["#f5c542","#26d07c","#4dabf7","#ff6b6b","#b197fc","#ffa94d","#3bc9db","#f783ac","#a9e34b","#748ffc"];
  const combine = document.getElementById("combine").checked;
  const totalCost = series.reduce((a, s) => a + s.h.price * s.h.shares, 0);
  const datasets = (combine && series.length > 1)
    ? [{ label: "Combined P/L (" + series.map(s => s.h.ticker).join(", ") + ")", cost: totalCost,
         data: times.map((_, i) => series.reduce((a, s) => a + s.pl[i], 0)), borderColor: colors[0], pointRadius: 0, tension: .2 }]
    : series.map((s, i) => ({ label: s.h.ticker, cost: s.h.price * s.h.shares,
         data: s.pl, borderColor: colors[i % 10], pointRadius: 0, tension: .2 }));

  // Shared range so the right-hand % axis lines up exactly with the left-hand $ axis.
  const vals = datasets.flatMap(ds => ds.data).concat(0);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || Math.max(Math.abs(hi), 1) * 0.1;
  lo -= pad; hi += pad;
  const toPct = v => (totalCost ? v / totalCost * 100 : 0);
  const fmtPct = v => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;

  // Green fill when in profit, red when in loss
  datasets.forEach(ds => {
    ds.borderWidth = 2;
    ds.fill = { target: "origin", above: "rgba(38,208,124,0.12)", below: "rgba(255,92,92,0.12)" };
  });
  const allPl = series.reduce((a, s) => a + s.pl[s.pl.length - 1], 0);
  const tot = document.getElementById("headline");
  tot.textContent = series.length ? fmt(allPl) : "—";
  tot.className = "headline " + (series.length ? cls(allPl) : "");

  if (chart) chart.destroy();
  chart = new Chart(document.getElementById("chart"), {
    type: "line", data: { labels, datasets },
    options: { interaction: { mode: "index", intersect: false },
      plugins: { tooltip: { callbacks: { label: c =>
        `${c.dataset.label}: ${fmt(c.parsed.y)} (${fmtPct(c.dataset.cost ? c.parsed.y / c.dataset.cost * 100 : 0)})` } } },
      scales: { y: { position: "left", min: lo, max: hi,
                     title: { display: true, text: "Profit / Loss (AUD)" }, ticks: { callback: v => fmt(v) } },
                y2: { position: "right", min: toPct(lo), max: toPct(hi), grid: { drawOnChartArea: false },
                      title: { display: true, text: "Profit / Loss (% of cost)" }, ticks: { callback: v => fmtPct(v) } },
                x: { ticks: { maxTicksLimit: 12 } } } }
  });

  const sb = document.querySelector("#summary tbody");
  sb.innerHTML = "";
  let tc = 0, tv = 0, tchg = 0;
  const pct = (a, b) => (b ? (a / b * 100).toFixed(2) : "0.00") + "%";
  series.forEach(({ h, d }) => {
    // Baseline = last close before the period (e.g. previous day's close); fall back to first point.
    const start = d.prevClose ?? d.points[0][1], cur = d.points[d.points.length - 1][1];
    const cost = h.price * h.shares, value = cur * h.shares, pl = value - cost, chg = (cur - start) * h.shares;
    tc += cost; tv += value; tchg += chg;
    sb.insertAdjacentHTML("beforeend", `<tr><td>${h.ticker}</td><td>${h.shares}</td><td>${fmt(h.price)}</td>
      <td>${fmt(cost)}</td><td>${fmt(start)}</td><td>${fmt(cur)}</td><td>${fmt(value)}</td>
      <td class="${cls(pl)}">${fmt(pl)}</td><td class="${cls(pl)}">${pct(pl, cost)}</td>
      <td class="${cls(chg)}">${fmt(chg)}</td></tr>`);
  });
  if (series.length > 1) {
    const pl = tv - tc;
    sb.insertAdjacentHTML("beforeend", `<tr style="font-weight:700"><td>TOTAL</td><td></td><td></td><td>${fmt(tc)}</td>
      <td></td><td></td><td>${fmt(tv)}</td><td class="${cls(pl)}">${fmt(pl)}</td>
      <td class="${cls(pl)}">${pct(pl, tc)}</td><td class="${cls(tchg)}">${fmt(tchg)}</td></tr>`);
  }
}

tbody.addEventListener("change", () => { renderTickerList(); refresh(); });
document.getElementById("tickerList").addEventListener("change", refresh);
document.getElementById("combine").addEventListener("change", refresh);
document.getElementById("selAll").onclick = () => { document.querySelectorAll("#tickerList input").forEach(c => c.checked = true); refresh(); };
document.getElementById("selNone").onclick = () => { document.querySelectorAll("#tickerList input").forEach(c => c.checked = false); refresh(); };
document.querySelectorAll("#periods button").forEach(b => b.onclick = () => {
  document.querySelectorAll("#periods button").forEach(x => x.classList.remove("active"));
  b.classList.add("active"); period = b.dataset.p; refresh();
});

// Collapsible cards: click a card header to collapse/expand; state persists.
const COLLAPSE_STORE = "etfCollapsed";
const collapsed = JSON.parse(localStorage.getItem(COLLAPSE_STORE) || "{}");
document.querySelectorAll(".card").forEach(card => {
  const head = card.querySelector(".card-head");
  if (!head) return;
  const key = head.querySelector("h3").textContent.trim();
  const body = document.createElement("div");
  body.className = "card-body";
  while (head.nextSibling) body.appendChild(head.nextSibling);
  card.appendChild(body);
  const chev = document.createElement("span");
  chev.className = "chev";
  chev.textContent = "▾";
  head.querySelector("h3").prepend(chev);
  head.title = "Click to collapse / expand";
  if (collapsed[key]) card.classList.add("collapsed");
  head.addEventListener("click", e => {
    if (e.target.closest("button, input, label")) return; // don't toggle on header controls
    card.classList.toggle("collapsed");
    collapsed[key] = card.classList.contains("collapsed");
    localStorage.setItem(COLLAPSE_STORE, JSON.stringify(collapsed));
    if (!collapsed[key] && chart) chart.resize();
  });
});

renderTickerList();
refresh();

