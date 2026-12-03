// backend/tools/lowStock.js
const { all } = require("../db/database");
const { resolveStore, positiveInt } = require("./helpers");

module.exports = {
  name: "low_stock",
  description:
    "Lists products at one store that are running low, ranked by how soon they'll run out. " +
    "'Days of cover' = current quantity / average daily units sold over the trailing 30 days " +
    "(sales derived from the restock log — see get_sales). A product is flagged if its days of " +
    "cover is below days_of_cover (default 7), or — when it has no recent sales history to compute " +
    "a rate from — if its quantity is at or below its low_stock_threshold.",
  input_schema: {
    type: "object",
    properties: {
      store: { type: "string", description: "Exact store name, e.g. \"Downtown\"" },
      days_of_cover: { type: "integer", description: "Flag items with fewer days of stock left than this. Default 7.", default: 7 },
    },
    required: ["store"],
  },

  validate: async (input) => {
    const store = await resolveStore(input.store);
    const days_of_cover = input.days_of_cover == null ? 7 : positiveInt(input.days_of_cover, "days_of_cover");
    return { store: store.name, store_id: store.id, days_of_cover };
  },

  run: async (input) => {
    const rows = await all(
      `SELECT p.sku, p.name AS product, i.quantity, i.low_stock_threshold,
              COALESCE((
                SELECT -SUM(r.qty_added) FROM restock_log r
                WHERE r.product_id = i.product_id AND r.outlet_id = i.outlet_id
                  AND r.qty_added < 0 AND r.created_at >= datetime('now', '-30 days')
              ), 0) AS units_sold_30d
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       WHERE i.outlet_id = ?`,
      [input.store_id]
    );

    const flagged = rows
      .map(r => {
        const avgDaily = r.units_sold_30d / 30;
        const daysOfCover = avgDaily > 0 ? r.quantity / avgDaily : null;
        const isLow = daysOfCover !== null
          ? daysOfCover < input.days_of_cover
          : r.quantity <= r.low_stock_threshold;
        return {
          sku: r.sku,
          product: r.product,
          quantity: r.quantity,
          avg_daily_units: Number(avgDaily.toFixed(2)),
          days_of_cover: daysOfCover === null ? null : Number(daysOfCover.toFixed(1)),
          basis: daysOfCover === null ? "no recent sales data — using low_stock_threshold" : "sales velocity",
          isLow,
        };
      })
      .filter(r => r.isLow)
      .sort((a, b) => (a.days_of_cover ?? Infinity) - (b.days_of_cover ?? Infinity));

    return { store: input.store, days_of_cover_threshold: input.days_of_cover, count: flagged.length, items: flagged };
  },
};
