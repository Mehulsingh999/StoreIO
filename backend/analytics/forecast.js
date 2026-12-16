// backend/analytics/forecast.js
// Demand forecast, measured before it's trusted, then turned into reorder quantities.
//
// Backtest: hide the last 28 days of each store-product series, forecast them from what came
// before, compare with what really sold.
//   last_week : each day = same weekday last week (what most owners do in their heads)
//   avg_28    : each day = average of the last 28 days
//   weekday   : weekday pattern from the last 12 weeks x the last 14 days' level with that pattern
//               taken out (the model we ship). Window sizes were picked on Favorita's backtest
//               (14.4% vs 15.0% for 28/56), so treat that small gain as optimistic.
// Metric: WAPE = total |error| / total units sold (lower is better); bias > 0 = forecast too high.
//
// Pure functions: no database access, so they're easy to test.

const H = 28;
const Z = { 0.9: 1.28, 0.95: 1.645, 0.98: 2.05, 0.99: 2.33 };

const addDays = (iso, n) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (iso) => new Date(iso + "T00:00:00Z").getUTCDay();
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

// rows: [{ outlet_id, product_id, sale_date, qty }] (one or more rows per day) ->
// Map key "outlet|product" -> { outlet_id, product_id, dates: [...], qty: [...] } with every day
// from the first to the last date in the data filled (0 when nothing sold).
function buildSeries(rows) {
  if (!rows.length) return new Map();
  let first = rows[0].sale_date, last = rows[0].sale_date;
  for (const r of rows) {
    if (r.sale_date < first) first = r.sale_date;
    if (r.sale_date > last) last = r.sale_date;
  }
  const days = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  const index = new Map(days.map((d, i) => [d, i]));
  const series = new Map();
  for (const r of rows) {
    const key = `${r.outlet_id}|${r.product_id}`;
    if (!series.has(key)) {
      series.set(key, { outlet_id: r.outlet_id, product_id: r.product_id, dates: days, qty: new Array(days.length).fill(0) });
    }
    series.get(key).qty[index.get(r.sale_date)] += Number(r.qty) || 0;
  }
  return series;
}

// Forecast the next `h` days after position `t` (inclusive history up to t) with each method.
function forecastFrom(qty, dates, t, h) {
  const plain = mean(qty.slice(Math.max(0, t - 27), t + 1));
  const from = Math.max(0, t - 83);
  const hist = qty.slice(from, t + 1);
  const histMean = mean(hist);
  const byDow = Array.from({ length: 7 }, () => []);
  hist.forEach((q, i) => byDow[weekday(dates[from + i])].push(q));
  const factor = byDow.map((xs) => (histMean > 0 && xs.length ? mean(xs) / histMean : 1));
  const lvlFrom = Math.max(0, t - 13);
  const level = mean(qty.slice(lvlFrom, t + 1).map((q, i) => q / (factor[weekday(dates[lvlFrom + i])] || 1)));
  const out = { last_week: [], avg_28: [], weekday: [] };
  for (let k = 1; k <= h; k++) {
    const day = addDays(dates[t], k);
    out.last_week.push(qty[t - 6 + ((k - 1) % 7)] ?? plain);
    out.avg_28.push(plain);
    out.weekday.push(level * factor[weekday(day)]);
  }
  return out;
}

const MIN_HISTORY = 84 + H;

function backtest(series) {
  const methods = ["last_week", "avg_28", "weekday"];
  const err = Object.fromEntries(methods.map((m) => [m, { abs: 0, signed: 0 }]));
  let actualTotal = 0, points = 0;
  const residualSd = new Map();
  for (const [key, s] of series) {
    if (s.qty.length < MIN_HISTORY) continue;
    const t = s.qty.length - H - 1;
    const f = forecastFrom(s.qty, s.dates, t, H);
    const actual = s.qty.slice(t + 1, t + 1 + H);
    const resid = [];
    actual.forEach((a, i) => {
      actualTotal += a;
      points++;
      for (const m of methods) {
        err[m].abs += Math.abs(f[m][i] - a);
        err[m].signed += f[m][i] - a;
      }
      resid.push(f.weekday[i] - a);
    });
    const mu = mean(resid);
    residualSd.set(key, Math.sqrt(mean(resid.map((r) => (r - mu) ** 2))));
  }
  const scores = {};
  for (const m of methods) {
    scores[m] = actualTotal > 0
      ? { wape: err[m].abs / actualTotal, bias: err[m].signed / actualTotal }
      : { wape: null, bias: null };
  }
  return { scores, points, series_tested: residualSd.size, residualSd, horizon_days: H };
}

// onHand: Map key -> units on hand (missing = unknown). Returns one row per series, biggest order first.
function reorder(series, onHand, residualSd, { lead = 7, review = 7, service = 0.95 } = {}) {
  const z = Z[service] ?? 1.645;
  const horizon = lead + review;
  const rows = [];
  for (const [key, s] of series) {
    if (s.qty.length < 56) continue;
    const t = s.qty.length - 1;
    const need = forecastFrom(s.qty, s.dates, t, horizon).weekday.reduce((a, b) => a + b, 0);
    const sd = residualSd.get(key) ?? Math.sqrt(mean(s.qty.slice(-28).map((q) => (q - mean(s.qty.slice(-28))) ** 2)));
    const safety = z * sd * Math.sqrt(lead);
    const have = onHand.has(key) ? onHand.get(key) : null;
    rows.push({
      outlet_id: s.outlet_id, product_id: s.product_id, on_hand: have,
      forecast_units: Math.round(need * 10) / 10, safety_stock: Math.round(safety * 10) / 10,
      order_qty: Math.max(0, Math.ceil(need + safety - (have ?? 0))),
    });
  }
  return rows.sort((a, b) => b.order_qty - a.order_qty);
}

// Days of cover from the last 28 days of sales. price: Map key -> unit price (for $ at retail).
function stockAlerts(series, onHand, price, { lead = 7, overstockDays = 60, targetDays = 30 } = {}) {
  const out = [];
  for (const [key, s] of series) {
    if (!onHand.has(key)) continue;
    const avg = mean(s.qty.slice(-28));
    const have = onHand.get(key);
    const cover = avg > 0 ? have / avg : Infinity;
    const p = price.get(key) || 0;
    let status = "ok", usd = 0;
    if (cover < lead) { status = "stockout_risk"; usd = (lead - cover) * avg * p; }
    else if (cover > overstockDays) { status = "overstock"; usd = (have - avg * targetDays) * p; }
    out.push({
      outlet_id: s.outlet_id, product_id: s.product_id, status, on_hand: have,
      avg_daily: Math.round(avg * 10) / 10, days_cover: Number.isFinite(cover) ? Math.round(cover * 10) / 10 : null,
      usd_at_risk: Math.round(usd * 100) / 100,
    });
  }
  return out;
}

module.exports = { H, buildSeries, forecastFrom, backtest, reorder, stockAlerts, addDays, weekday };
