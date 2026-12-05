// backend/tools/adjustStock.js
const { run, get } = require("../db/database");
const { resolveStore, resolveProductAtStore, requiredString } = require("./helpers");

module.exports = {
  name: "adjust_stock",
  description:
    "Adjusts a SKU's on-hand quantity at a store by a delta (positive to add, negative to remove), " +
    "for corrections like spoilage, damage or a recount — not for receiving orders or transfers, " +
    "which have their own tools. Adjustments of 10 units or fewer (absolute value) apply immediately; " +
    "larger adjustments are queued for manager approval instead of running.",
  input_schema: {
    type: "object",
    properties: {
      sku:    { type: "string", description: "Product SKU, e.g. \"BEV-COF-001\"" },
      store:  { type: "string", description: "Exact store name, e.g. \"Downtown\"" },
      delta:  { type: "integer", description: "Signed change in quantity. Example: -3 for 3 units spoiled, 5 for a recount correction." },
      reason: { type: "string", description: "Why the stock is being adjusted. Example: \"3 units damaged in storage\"" },
    },
    required: ["sku", "store", "delta", "reason"],
  },

  validate: async (input) => {
    const store = await resolveStore(input.store);
    const product = await resolveProductAtStore(input.sku, store);
    const delta = Number(input.delta);
    if (!Number.isInteger(delta) || delta === 0) throw new Error(`delta must be a non-zero whole number, got ${JSON.stringify(input.delta)}.`);
    const reason = requiredString(input.reason, "reason");
    return {
      sku: product.sku, store: store.name, store_id: store.id, product_id: product.id,
      product_name: product.name, delta, reason, unit_price: product.price,
    };
  },

  // Applies the change directly. Called either by the policy gate (small
  // deltas) or by the approvals route after a manager approves a held one.
  apply: async (input, { user }) => {
    const prev = await get("SELECT quantity FROM inventory WHERE product_id=? AND outlet_id=?", [input.product_id, input.store_id]);
    const prevQty = prev?.quantity ?? 0;
    const newQty = prevQty + input.delta;
    await run(
      `INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold) VALUES (?,?,?,5)
       ON CONFLICT(product_id,outlet_id) DO UPDATE SET quantity=excluded.quantity, updated_at=CURRENT_TIMESTAMP`,
      [input.product_id, input.store_id, newQty]
    );
    await run(
      "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user) VALUES (?,?,?,?,?)",
      [input.product_id, input.store_id, input.delta, input.reason, user]
    );
    return { sku: input.sku, store: input.store, previous_quantity: prevQty, new_quantity: newQty, delta: input.delta };
  },
};
