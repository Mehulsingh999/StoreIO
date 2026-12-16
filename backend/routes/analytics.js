// backend/routes/analytics.js
// Analytics page: forecast accuracy + reorder list, stock alerts, ask your data, weekly review.
// Everything here reads; nothing writes store data (usage logging aside).
const router = require("express").Router();
const { all, queryReadOnly } = require("../db/database");
const { auth } = require("../middleware/auth");
const { buildSeries, backtest, reorder, stockAlerts } = require("../analytics/forecast");
const { weeklyTrend, byCategory } = require("../analytics/trend");
const { weeklyFacts, checkNumbers, REVIEW_SYSTEM } = require("../analytics/review");
const { askData } = require("../analytics/ask");
const { makeClaude, MODEL } = require("../analytics/claude");

const num = (v, d) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : d);

async function loadData(outletId) {
  const where = outletId ? "WHERE s.outlet_id = ?" : "";
  const params = outletId ? [outletId] : [];
  const rows = await all(
    `SELECT s.outlet_id, s.product_id, substr(s.sale_date, 1, 10) AS sale_date,
            SUM(s.qty) AS qty, SUM(s.qty * COALESCE(s.unit_price, 0)) AS revenue
     FROM sales s ${where} GROUP BY s.outlet_id, s.product_id, substr(s.sale_date, 1, 10)`, params);
  const outlets = new Map((await all("SELECT id, name FROM outlets")).map((o) => [o.id, o.name]));
  const products = new Map((await all("SELECT id, name, sku, price, category_id FROM products")).map((p) => [p.id, p]));
  const categories = new Map((await all("SELECT id, name FROM categories")).map((c) => [c.id, c.name]));
  const inv = await all(`SELECT product_id, outlet_id, quantity, low_stock_threshold FROM inventory ${outletId ? "WHERE outlet_id = ?" : ""}`, params);
  const onHand = new Map(inv.map((i) => [`${i.outlet_id}|${i.product_id}`, Number(i.quantity) || 0]));
  const price = new Map([...products.values()].flatMap((p) =>
    inv.filter((i) => i.product_id === p.id).map((i) => [`${i.outlet_id}|${p.id}`, Number(p.price) || 0])));
  return { rows, outlets, products, categories, inv, onHand, price, series: buildSeries(rows) };
}

const label = (d, r) => ({
  outlet: d.outlets.get(r.outlet_id) ?? `#${r.outlet_id}`,
  product: d.products.get(r.product_id)?.name ?? `#${r.product_id}`,
  sku: d.products.get(r.product_id)?.sku ?? null,
  category: d.categories.get(d.products.get(r.product_id)?.category_id) ?? null,
});

// GET /api/analytics/overview?outlet_id=
router.get("/overview", auth, async (req, res) => {
  try {
    const d = await loadData(num(req.query.outlet_id, null));
    const dates = d.rows.map((r) => r.sale_date).sort();
    const lastDay = dates[dates.length - 1] ?? null;
    const cutoff30 = lastDay ? (() => { const dt = new Date(lastDay + "T00:00:00Z"); dt.setUTCDate(dt.getUTCDate() - 29); return dt.toISOString().slice(0, 10); })() : null;
    const unitsLast30d = cutoff30 ? Math.round(d.rows.filter((r) => r.sale_date >= cutoff30).reduce((a, r) => a + (Number(r.qty) || 0), 0)) : 0;
    const categorized = d.rows.map((r) => ({
      category: d.categories.get(d.products.get(r.product_id)?.category_id) ?? null,
      qty: r.qty, revenue: r.revenue,
    }));
    const byCat = byCategory(categorized);
    let forecastAccuracyPct = null;
    if (d.series.size) {
      const bt = backtest(d.series);
      if (bt.scores.weekday.wape != null) forecastAccuracyPct = Math.round((1 - bt.scores.weekday.wape) * 1000) / 10;
    }
    res.json({
      sales_rows: d.rows.length, series: d.series.size,
      first_day: dates[0] ?? null, last_day: lastDay,
      days: d.series.size ? [...d.series.values()][0].dates.length : 0,
      has_prices: d.rows.some((r) => r.revenue > 0), items_with_stock: d.inv.length, model: MODEL,
      units_last_30d: unitsLast30d, categories_tracked: byCat.length, forecast_accuracy_pct: forecastAccuracyPct,
      trend: weeklyTrend(d.rows), by_category: byCat.slice(0, 10),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/analytics/forecast?outlet_id=&lead=7&review=7&service=0.95
router.get("/forecast", auth, async (req, res) => {
  try {
    const d = await loadData(num(req.query.outlet_id, null));
    if (!d.series.size) return res.json({ empty: true, message: "No sales history yet. Import sales to see a forecast." });
    const bt = backtest(d.series);
    const opts = { lead: num(req.query.lead, 7), review: num(req.query.review, 7), service: num(req.query.service, 0.95) };
    const list = reorder(d.series, d.onHand, bt.residualSd, opts).slice(0, 100).map((r) => ({ ...label(d, r), ...r }));
    res.json({ scores: bt.scores, series_tested: bt.series_tested, points: bt.points, horizon_days: bt.horizon_days, ...opts, reorder: list });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/analytics/alerts?outlet_id=&lead=7
router.get("/alerts", auth, async (req, res) => {
  try {
    const d = await loadData(num(req.query.outlet_id, null));
    const lead = num(req.query.lead, 7);
    const withSales = stockAlerts(d.series, d.onHand, d.price, { lead }).map((a) => ({ ...label(d, a), method: "days of cover", ...a }));
    // Items with stock but no sales history: fall back to their low-stock threshold.
    const covered = new Set(d.series.keys());
    const thresholdOnly = d.inv
      .filter((i) => !covered.has(`${i.outlet_id}|${i.product_id}`) && Number(i.quantity) <= Number(i.low_stock_threshold))
      .map((i) => ({ ...label(d, i), outlet_id: i.outlet_id, product_id: i.product_id, method: "below threshold",
        status: "low_stock", on_hand: i.quantity, threshold: i.low_stock_threshold, days_cover: null, usd_at_risk: 0 }));
    const flagged = [...withSales.filter((a) => a.status !== "ok"), ...thresholdOnly]
      .sort((a, b) => (a.days_cover ?? -1) - (b.days_cover ?? -1));
    res.json({ lead, checked: d.inv.length,
      counts: flagged.reduce((m, a) => ({ ...m, [a.status]: (m[a.status] || 0) + 1 }), {}), alerts: flagged.slice(0, 100) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/analytics/ask  { question }
router.post("/ask", auth, async (req, res) => {
  const question = String(req.body?.question || "").trim();
  if (!question) return res.status(400).json({ error: "question is required" });
  try {
    const out = await askData(question, {
      queryFn: (sql) => queryReadOnly(sql),
      callClaude: makeClaude("analytics_ask", req.user?.username),
    });
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/analytics/review  { outlet_id? }
router.post("/review", auth, async (req, res) => {
  try {
    const d = await loadData(num(req.body?.outlet_id, null));
    const daily = d.rows.map((r) => ({ ...label(d, r), sale_date: r.sale_date, qty: r.qty, revenue: r.revenue }));
    const alerts = stockAlerts(d.series, d.onHand, d.price).map((a) => ({ ...label(d, a), ...a }));
    const facts = weeklyFacts(daily, alerts);
    if (!facts) return res.json({ empty: true, message: "No sales history yet." });
    const claude = makeClaude("analytics_review", req.user?.username);
    const write = async (extra = "") => {
      const r = await claude({ system: REVIEW_SYSTEM, maxTokens: 700,
        messages: [{ role: "user", content: JSON.stringify(facts) + extra }] });
      return r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    };
    let text = await write();
    let check = checkNumbers(text, facts);
    let retried = false;
    if (check.untraceable.length) {   // one retry, telling it exactly which numbers weren't facts
      retried = true;
      text = await write(`\n\nYour previous draft used numbers that are not in the facts: ${check.untraceable.join(", ")}. Rewrite it using only numbers from the facts.`);
      check = checkNumbers(text, facts);
    }
    res.json({ review: text, check, retried, facts });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
