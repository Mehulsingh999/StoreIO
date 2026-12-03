// backend/tools/helpers.js
// Shared lookups used by multiple tools. Every helper throws an Error whose
// message already tells the model how to fix the call — those messages are
// returned to the model verbatim as a failed tool_result.
const { run, get, all } = require("../db/database");

const resolveStore = async (name) => {
  const outlets = await all("SELECT id, name, address FROM outlets ORDER BY name");
  const match = outlets.find(o => o.name.toLowerCase() === String(name ?? "").toLowerCase());
  if (!match) {
    const valid = outlets.map(o => o.name).join(", ") || "(no stores exist yet)";
    throw new Error(`Unknown store '${name}'. Valid: ${valid}`);
  }
  return match;
};

// A SKU is only unique per-store (products are created per-outlet), so the
// store must already be resolved before looking up a product.
const resolveProductAtStore = async (sku, store) => {
  const product = await get(
    "SELECT * FROM products WHERE sku = ? COLLATE NOCASE AND outlet_id = ?",
    [sku, store.id]
  );
  if (!product) {
    const candidates = await all(
      "SELECT sku FROM products WHERE outlet_id = ? AND sku IS NOT NULL AND sku != '' ORDER BY sku LIMIT 10",
      [store.id]
    );
    const hint = candidates.length
      ? ` Known SKUs at ${store.name}: ${candidates.map(c => c.sku).join(", ")}.`
      : ` ${store.name} has no SKUs recorded yet.`;
    throw new Error(`Unknown SKU '${sku}' at store '${store.name}'.${hint} Try search_products to find the right SKU.`);
  }
  return product;
};

// "Last known cost" for a line item: the unit_price from the most recently
// approved purchase order for this SKU at this store, falling back to the
// product's catalog price (the schema has no dedicated cost field).
const getLastKnownCost = async (sku, storeId) => {
  const approved = await all(
    "SELECT payload, decided_at FROM approvals WHERE type='order' AND status='approved' ORDER BY decided_at DESC"
  );
  for (const row of approved) {
    let payload;
    try { payload = JSON.parse(row.payload); } catch { continue; }
    if (payload.store_id !== storeId) continue;
    const line = (payload.lines || []).find(l => l.sku.toLowerCase() === sku.toLowerCase());
    if (line) return { cost: line.unit_price, source: "last approved order" };
  }
  const product = await get(
    "SELECT price FROM products WHERE sku = ? COLLATE NOCASE AND outlet_id = ?",
    [sku, storeId]
  );
  if (product) return { cost: product.price, source: "catalog price (no prior order on record)" };
  return { cost: null, source: null };
};

const positiveInt = (value, field) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${field} must be a positive whole number, got ${JSON.stringify(value)}.`);
  return n;
};

const nonNegativeNumber = (value, field) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${field} must be a non-negative number, got ${JSON.stringify(value)}.`);
  return n;
};

const requiredString = (value, field) => {
  const s = String(value ?? "").trim();
  if (!s) throw new Error(`${field} is required.`);
  return s;
};

module.exports = {
  resolveStore,
  resolveProductAtStore,
  getLastKnownCost,
  positiveInt,
  nonNegativeNumber,
  requiredString,
};
