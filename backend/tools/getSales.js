// backend/tools/getSales.js
const { get } = require("../db/database");
const { resolveStore, resolveProductAtStore, positiveInt } = require("./helpers");

module.exports = {
  name: "get_sales",
  description:
    "Returns units sold for one SKU at one store over the trailing N days (default 30). " +
    "This system has no separate point-of-sale feed — 'sold' is derived from recorded stock " +
    "decreases in the restock log, so manual stock corrections that lower quantity are counted too.",
  input_schema: {
    type: "object",
    properties: {
      sku:   { type: "string", description: "Product SKU, e.g. \"BEV-COF-001\"" },
      store: { type: "string", description: "Exact store name, e.g. \"Downtown\"" },
      days:  { type: "integer", description: "Trailing window in days. Default 30.", default: 30 },
    },
    required: ["sku", "store"],
  },

  validate: async (input) => {
    const store = await resolveStore(input.store);
    const product = await resolveProductAtStore(input.sku, store);
    const days = input.days == null ? 30 : positiveInt(input.days, "days");
    return { sku: product.sku, store: store.name, store_id: store.id, product_id: product.id, days };
  },

  run: async (input) => {
    const row = await get(
      `SELECT COALESCE(-SUM(qty_added), 0) AS units_sold, COUNT(*) AS transactions
       FROM restock_log
       WHERE product_id = ? AND outlet_id = ? AND qty_added < 0
         AND created_at >= datetime('now', ?)`,
      [input.product_id, input.store_id, `-${input.days} days`]
    );
    const units_sold = row?.units_sold ?? 0;
    return {
      sku: input.sku,
      store: input.store,
      days: input.days,
      units_sold,
      transactions: row?.transactions ?? 0,
      avg_daily_units: Number((units_sold / input.days).toFixed(2)),
    };
  },
};
