// backend/agents/restock.js
// For each store+SKU below 7 days of cover: transfer from a store with
// surplus (>21 days) if one exists, otherwise order from the cheapest
// supplier on file. Plain code (restockLogic.js) decides every number —
// Haiku only writes a one-sentence human-readable reason afterward, and
// its failure never blocks the decision.
const { all, get } = require("../db/database");
const policy = require("../policy");
const { TOOL_MAP } = require("../tools");
const { daysOfCover, decideAction, calcRestockQty, calcSpareQty } = require("./restockLogic");

const CHAT_MODEL = process.env.CHAT_MODEL || "claude-haiku-4-5";
const AGENT_USER = "restock-agent";

const SOLD_30D_SQL = `
  COALESCE((
    SELECT -SUM(r.qty_added) FROM restock_log r
    WHERE r.product_id = p.id AND r.outlet_id = i.outlet_id
      AND r.qty_added < 0 AND r.created_at >= datetime('now', '-30 days')
  ), 0)
`;

const writeReason = async (apiKey, facts) => {
  if (!apiKey) return defaultReason(facts);
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: CHAT_MODEL, max_tokens: 60,
        messages: [{ role: "user", content: `Write ONE short sentence (no preamble) explaining this restock decision to a store manager: ${JSON.stringify(facts)}` }],
      }),
    });
    const data = await response.json();
    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
    return text || defaultReason(facts);
  } catch {
    return defaultReason(facts);
  }
};

const defaultReason = (facts) =>
  facts.action === "transfer"
    ? `${facts.sku} at ${facts.store} has ${facts.daysOfCover.toFixed(1)} days of cover — transferring ${facts.qty} units from ${facts.fromStore}, which has surplus.`
    : `${facts.sku} at ${facts.store} has ${facts.daysOfCover.toFixed(1)} days of cover — ordering ${facts.qty} units from ${facts.supplierName}, the cheapest supplier on file.`;

const cheapestSupplierFor = async (sku) => {
  const row = await get(`
    SELECT sp.supplier_id AS supplierId, s.name AS supplierName, sp.agreed_price AS agreedPrice
    FROM supplier_prices sp
    JOIN suppliers s ON s.id = sp.supplier_id
    WHERE sp.sku = ? COLLATE NOCASE
      AND sp.effective_date = (
        SELECT MAX(sp2.effective_date) FROM supplier_prices sp2
        WHERE sp2.supplier_id = sp.supplier_id AND sp2.sku = sp.sku COLLATE NOCASE
      )
    ORDER BY sp.agreed_price ASC LIMIT 1
  `, [sku]);
  return row || null;
};

// True if a pending order/transfer approval already covers this sku+store —
// so a re-run of the agent (daily cron, or a manual trigger) doesn't pile up
// duplicate proposals for the same thing while one is still waiting on the manager.
const hasPendingProposal = async (actionType, sku, outletId) => {
  const rows = await all("SELECT payload FROM approvals WHERE type=? AND status='pending'", [actionType]);
  for (const r of rows) {
    let p;
    try { p = JSON.parse(r.payload); } catch { continue; }
    if (actionType === "order" && p.store_id === outletId && (p.lines || []).some(l => l.sku === sku)) return true;
    if (actionType === "transfer" && p.to_store_id === outletId && p.sku === sku) return true;
  }
  return false;
};

const otherStoresFor = async (sku, excludeOutletId) => {
  const rows = await all(`
    SELECT i.outlet_id AS outletId, o.name AS store, p.id AS productId, i.quantity AS onHand, ${SOLD_30D_SQL} AS sold30d
    FROM inventory i JOIN products p ON p.id = i.product_id JOIN outlets o ON o.id = i.outlet_id
    WHERE p.sku = ? COLLATE NOCASE AND i.outlet_id != ?
  `, [sku, excludeOutletId]);
  return rows.map(r => ({
    store: r.store, outletId: r.outletId, productId: r.productId, onHand: r.onHand,
    avgDaily: r.sold30d / 30, daysOfCover: daysOfCover(r.onHand, r.sold30d),
  }));
};

const runRestockAgent = async ({ apiKey } = {}) => {
  const candidates = await all(`
    SELECT p.id AS productId, p.sku, p.name AS productName, i.outlet_id AS outletId, o.name AS store,
           i.quantity AS onHand, ${SOLD_30D_SQL} AS sold30d
    FROM inventory i JOIN products p ON p.id = i.product_id JOIN outlets o ON o.id = i.outlet_id
    WHERE p.sku IS NOT NULL AND p.sku != ''
  `);

  const proposals = [];
  for (const c of candidates) {
    const dc = daysOfCover(c.onHand, c.sold30d);
    if (dc >= 7) continue;
    const avgDaily = c.sold30d / 30;

    const otherStores = await otherStoresFor(c.sku, c.outletId);
    const cheapestSupplier = await cheapestSupplierFor(c.sku);
    const decision = decideAction({ daysOfCover: dc, otherStores, cheapestSupplier });
    if (decision.action === "none") continue;

    if (decision.action === "transfer") {
      if (await hasPendingProposal("transfer", c.sku, c.outletId)) continue;

      const donor = decision.donor;
      const desired = calcRestockQty(avgDaily, c.onHand);
      const spare = calcSpareQty(donor.avgDaily, donor.onHand);
      const qty = Math.min(desired, spare);
      if (qty <= 0) continue; // donor can't actually spare anything — fall through silently

      const reason = await writeReason(apiKey, { action: "transfer", sku: c.sku, store: c.store, daysOfCover: dc, fromStore: donor.store, qty });
      const outcome = await policy.gate("propose_transfer", {
        sku: c.sku, qty,
        from_store: donor.store, from_store_id: donor.outletId, from_product_id: donor.productId,
        to_store: c.store, to_store_id: c.outletId, to_product_id: c.productId,
      }, TOOL_MAP.propose_transfer, AGENT_USER);
      proposals.push({ sku: c.sku, store: c.store, action: "transfer", qty, fromStore: donor.store, reason, approvalId: outcome.approvalId });
    }

    if (decision.action === "order") {
      if (await hasPendingProposal("order", c.sku, c.outletId)) continue;

      const qty = calcRestockQty(avgDaily, c.onHand);
      const reason = await writeReason(apiKey, { action: "order", sku: c.sku, store: c.store, daysOfCover: dc, supplierName: decision.supplier.supplierName, qty });
      const outcome = await policy.gate("propose_order", {
        supplier: decision.supplier.supplierName, store: c.store, store_id: c.outletId,
        lines: [{ sku: c.sku, qty, unit_price: decision.supplier.agreedPrice, product_id: c.productId, product_name: c.productName }],
      }, TOOL_MAP.propose_order, AGENT_USER);
      proposals.push({ sku: c.sku, store: c.store, action: "order", qty, supplier: decision.supplier.supplierName, reason, approvalId: outcome.approvalId });
    }
  }

  return { checked: candidates.length, proposed: proposals.length, proposals };
};

module.exports = { runRestockAgent };
