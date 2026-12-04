// backend/tools/getInsights.js
const { all } = require("../db/database");
const { resolveStore } = require("./helpers");

module.exports = {
  name: "get_insights",
  description:
    "Returns the Anomaly Watcher's findings for one store: price creep, repeated supplier overcharges, and " +
    "possible shrink (stock drops with no matching sales). Each insight has a severity, a $ impact and a plain-English explanation.",
  input_schema: {
    type: "object",
    properties: {
      store: { type: "string", description: "Exact store name, e.g. \"Downtown\"" },
    },
    required: ["store"],
  },

  validate: async (input) => {
    const store = await resolveStore(input.store);
    return { store: store.name, store_id: store.id };
  },

  run: async (input) => {
    const rows = await all(
      `SELECT type, severity, sku, supplier_id, impact_usd, explanation, created_at
       FROM insights
       WHERE store_id IS NULL OR store_id = ?
       ORDER BY created_at DESC LIMIT 20`,
      [input.store_id]
    );
    return { store: input.store, count: rows.length, insights: rows };
  },
};
