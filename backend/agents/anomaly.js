// backend/agents/anomaly.js
const { all, run } = require("../db/database");
const { detectPriceCreep, detectRepeatedOvercharges, detectShrink } = require("./anomalyLogic");

const CHAT_MODEL = process.env.CHAT_MODEL || "claude-haiku-4-5";

const writeExplanation = async (apiKey, facts, fallback) => {
  if (!apiKey) return fallback;
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: CHAT_MODEL, max_tokens: 80,
        messages: [{ role: "user", content: `Write ONE short sentence (no preamble) explaining this anomaly to a store owner, using only these computed facts — don't add numbers that aren't here: ${JSON.stringify(facts)}` }],
      }),
    });
    const data = await response.json();
    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
    return text || fallback;
  } catch {
    return fallback;
  }
};

const insert = (insight) =>
  run(
    "INSERT INTO insights (type,severity,store_id,sku,supplier_id,impact_usd,explanation) VALUES (?,?,?,?,?,?,?)",
    [insight.type, insight.severity, insight.store_id ?? null, insight.sku ?? null, insight.supplier_id ?? null, insight.impact_usd ?? 0, insight.explanation]
  );

const runPriceCreepCheck = async (apiKey) => {
  const rows = await all(`
    SELECT sp.supplier_id, sp.sku, sp.agreed_price AS price, sp.effective_date AS date, s.name AS supplierName
    FROM supplier_prices sp JOIN suppliers s ON s.id = sp.supplier_id
    ORDER BY sp.supplier_id, sp.sku, sp.effective_date
  `);
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.supplier_id}|${r.sku}`;
    if (!groups.has(key)) groups.set(key, { supplier_id: r.supplier_id, sku: r.sku, supplierName: r.supplierName, history: [] });
    groups.get(key).history.push({ price: r.price, date: r.date });
  }

  const found = [];
  for (const g of groups.values()) {
    const result = detectPriceCreep(g.history);
    if (!result.creep) continue;
    const facts = { sku: g.sku, supplier: g.supplierName, fromPrice: result.fromPrice, toPrice: result.toPrice, pctChange: result.pctChange };
    const explanation = await writeExplanation(apiKey, facts,
      `${g.supplierName}'s price for ${g.sku} rose ${(result.pctChange * 100).toFixed(1)}% (from $${result.fromPrice} to $${result.toPrice}) over the last 90 days.`);
    const insight = {
      type: "price_creep", severity: result.pctChange > 0.25 ? "critical" : "warning",
      sku: g.sku, supplier_id: g.supplier_id, impact_usd: Number((result.toPrice - result.fromPrice).toFixed(2)), explanation,
    };
    await insert(insight);
    found.push(insight);
  }
  return found;
};

const runRepeatedOverchargeCheck = async (apiKey) => {
  const rows = await all("SELECT id, payload, created_at FROM approvals WHERE type = 'credit_request'");
  const bySupplier = new Map();
  for (const r of rows) {
    let payload;
    try { payload = JSON.parse(r.payload); } catch { continue; }
    const key = payload.supplier_id;
    if (!bySupplier.has(key)) bySupplier.set(key, { supplier_id: key, supplierName: payload.supplier_name, events: [], totalOvercharge: 0 });
    const g = bySupplier.get(key);
    g.events.push({ date: r.created_at });
    g.totalOvercharge += payload.total_overcharge || 0;
  }

  const found = [];
  for (const g of bySupplier.values()) {
    const result = detectRepeatedOvercharges(g.events);
    if (!result.repeated) continue;
    const facts = { supplier: g.supplierName, count: result.count, totalOvercharge: Number(g.totalOvercharge.toFixed(2)) };
    const explanation = await writeExplanation(apiKey, facts,
      `${g.supplierName} has overcharged on ${result.count} bills in the last 90 days, totaling $${g.totalOvercharge.toFixed(2)}.`);
    const insight = {
      type: "repeated_overcharge", severity: result.count >= 3 ? "critical" : "warning",
      supplier_id: g.supplier_id, impact_usd: Number(g.totalOvercharge.toFixed(2)), explanation,
    };
    await insert(insight);
    found.push(insight);
  }
  return found;
};

const runShrinkCheck = async (apiKey) => {
  const decreases = await all(`
    SELECT product_id, outlet_id, -SUM(qty_added) AS decrease
    FROM restock_log WHERE qty_added < 0 AND created_at >= datetime('now', '-90 days')
    GROUP BY product_id, outlet_id
  `);
  const sales = await all(`
    SELECT product_id, outlet_id, SUM(qty) AS sold
    FROM sales WHERE sale_date >= date('now', '-90 days')
    GROUP BY product_id, outlet_id
  `);
  const salesMap = new Map(sales.map(s => [`${s.product_id}|${s.outlet_id}`, s.sold]));

  const found = [];
  for (const d of decreases) {
    const totalSales = salesMap.get(`${d.product_id}|${d.outlet_id}`) || 0;
    const result = detectShrink({ totalDecrease: d.decrease, totalSales });
    if (!result.shrink) continue;

    const product = await all(
      "SELECT p.name, p.sku, p.price, o.name AS store, o.id AS storeId FROM products p, outlets o WHERE p.id = ? AND o.id = ?",
      [d.product_id, d.outlet_id]
    );
    const info = product[0];
    if (!info) continue;
    const impact = Number((result.amount * (info.price || 0)).toFixed(2));
    const facts = { product: info.name, store: info.store, units: result.amount, impact };
    const explanation = await writeExplanation(apiKey, facts,
      `${info.name} at ${info.store} dropped by ${result.amount} units with no matching sales recorded — possible shrink, ~$${impact.toFixed(2)}.`);
    const insight = {
      type: "possible_shrink", severity: result.amount >= 20 ? "critical" : "warning",
      store_id: info.storeId, sku: info.sku, impact_usd: impact, explanation,
    };
    await insert(insight);
    found.push(insight);
  }
  return found;
};

const runAnomalyWatcher = async ({ apiKey } = {}) => {
  const [priceCreep, repeatedOvercharges, shrink] = await Promise.all([
    runPriceCreepCheck(apiKey),
    runRepeatedOverchargeCheck(apiKey),
    runShrinkCheck(apiKey),
  ]);
  return { priceCreep, repeatedOvercharges, shrink, total: priceCreep.length + repeatedOvercharges.length + shrink.length };
};

module.exports = { runAnomalyWatcher };
