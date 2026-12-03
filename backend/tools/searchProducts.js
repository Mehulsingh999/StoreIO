// backend/tools/searchProducts.js
const { all } = require("../db/database");
const { requiredString } = require("./helpers");

module.exports = {
  name: "search_products",
  description:
    "Search products by name or SKU (case-insensitive substring match) across all stores. " +
    "Returns up to 25 matches, each with sku, name, store, category, price and current quantity. " +
    "Use this first whenever you don't already have an exact SKU + store.",
  input_schema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Text to search for, e.g. 'dark roast' or 'BEV-COF'. Example: \"coffee\"" },
    },
    required: ["query"],
  },

  validate: async (input) => ({ query: requiredString(input.query, "query") }),

  run: async ({ query }) => {
    const like = `%${query}%`;
    const rows = await all(
      `SELECT p.sku, p.name, p.price, o.name AS store, c.name AS category,
              COALESCE(i.quantity, 0) AS quantity
       FROM products p
       JOIN outlets o ON o.id = p.outlet_id
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN inventory i ON i.product_id = p.id AND i.outlet_id = p.outlet_id
       WHERE p.name LIKE ? OR p.sku LIKE ?
       ORDER BY p.name
       LIMIT 25`,
      [like, like]
    );
    return { count: rows.length, products: rows };
  },
};
