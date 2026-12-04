// backend/tools/proposeOrder.js
const { run, get } = require("../db/database");
const { resolveStore, resolveProductAtStore, requiredString, positiveInt, nonNegativeNumber } = require("./helpers");

module.exports = {
  name: "propose_order",
  description:
    "Proposes a purchase order (one or more existing SKUs, with quantity and unit price) to restock " +
    "one store. This never changes stock directly — it always creates a pending manager approval. " +
    "Orders over $500, or any line priced more than 10% above that SKU's last known cost, are flagged " +
    "'needs review' for the manager. Every SKU in `lines` must already exist as a product at `store` " +
    "(use search_products or get_stock first if you're not sure of the SKU).",
  input_schema: {
    type: "object",
    properties: {
      supplier: { type: "string", description: "Supplier name, e.g. \"Acme Wholesale\"" },
      store:    { type: "string", description: "Store the order restocks, e.g. \"Downtown\"" },
      lines: {
        type: "array",
        description: "Example: [{\"sku\":\"BEV-COF-001\",\"qty\":50,\"unit_price\":9.5}]",
        items: {
          type: "object",
          properties: {
            sku:        { type: "string" },
            qty:        { type: "integer", description: "Units to order. Must be positive." },
            unit_price: { type: "number", description: "Cost per unit in dollars." },
          },
          required: ["sku", "qty", "unit_price"],
        },
      },
    },
    required: ["supplier", "store", "lines"],
  },

  validate: async (input) => {
    const supplier = requiredString(input.supplier, "supplier");
    const store = await resolveStore(input.store);
    if (!Array.isArray(input.lines) || input.lines.length === 0) throw new Error("lines must be a non-empty array of {sku, qty, unit_price}.");

    const lines = [];
    for (const raw of input.lines) {
      const product = await resolveProductAtStore(raw.sku, store);
      const qty = positiveInt(raw.qty, `qty for ${raw.sku}`);
      const unit_price = nonNegativeNumber(raw.unit_price, `unit_price for ${raw.sku}`);
      lines.push({ sku: product.sku, qty, unit_price, product_id: product.id, product_name: product.name });
    }
    return { supplier, store: store.name, store_id: store.id, lines };
  },

  // Applies a previously-approved order: receives each line's qty into inventory.
  apply: async (input, { user }) => {
    for (const line of input.lines) {
      const prev = await get("SELECT quantity FROM inventory WHERE product_id=? AND outlet_id=?", [line.product_id, input.store_id]);
      const prevQty = prev?.quantity ?? 0;
      const newQty = prevQty + line.qty;
      await run(
        `INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold) VALUES (?,?,?,5)
         ON CONFLICT(product_id,outlet_id) DO UPDATE SET quantity=excluded.quantity, updated_at=CURRENT_TIMESTAMP`,
        [line.product_id, input.store_id, newQty]
      );
      await run(
        "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user) VALUES (?,?,?,?,?)",
        [line.product_id, input.store_id, line.qty, `PO received from ${input.supplier}`, user]
      );
    }
    return { store: input.store, supplier: input.supplier, lines_received: input.lines.length };
  },
};
