// backend/tools/getStock.js
const { get } = require("../db/database");
const { resolveStore, resolveProductAtStore, requiredString } = require("./helpers");

module.exports = {
  name: "get_stock",
  description:
    "Returns the current on-hand quantity and low-stock threshold for one SKU at one store. " +
    "Fails with the list of valid store names if the store is unknown, or the store's known SKUs if the SKU is unknown.",
  input_schema: {
    type: "object",
    properties: {
      sku:   { type: "string", description: "Product SKU, e.g. \"BEV-COF-001\"" },
      store: { type: "string", description: "Exact store name, e.g. \"Downtown\"" },
    },
    required: ["sku", "store"],
  },

  validate: async (input) => {
    const store = await resolveStore(input.store);
    const product = await resolveProductAtStore(requiredString(input.sku, "sku"), store);
    return { sku: product.sku, store: store.name, store_id: store.id, product_id: product.id, product_name: product.name };
  },

  run: async (input) => {
    const inv = await get(
      "SELECT quantity, low_stock_threshold FROM inventory WHERE product_id=? AND outlet_id=?",
      [input.product_id, input.store_id]
    );
    const quantity = inv?.quantity ?? 0;
    const threshold = inv?.low_stock_threshold ?? 5;
    return {
      sku: input.sku,
      store: input.store,
      product: input.product_name,
      quantity,
      low_stock_threshold: threshold,
      low_stock: quantity <= threshold,
    };
  },
};
