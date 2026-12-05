// backend/tools/proposeTransfer.js
const { run, get } = require("../db/database");
const { resolveStore, resolveProductAtStore, positiveInt } = require("./helpers");

module.exports = {
  name: "propose_transfer",
  description:
    "Proposes moving a quantity of one SKU from one store to another. This never changes stock " +
    "directly — it always creates a pending manager approval. The SKU must already exist as a " +
    "product at both stores.",
  input_schema: {
    type: "object",
    properties: {
      sku:        { type: "string", description: "Product SKU, e.g. \"BEV-COF-001\"" },
      from_store: { type: "string", description: "Store to move stock out of, e.g. \"Downtown\"" },
      to_store:   { type: "string", description: "Store to move stock into, e.g. \"Lakeside\"" },
      qty:        { type: "integer", description: "Units to transfer. Must be positive." },
    },
    required: ["sku", "from_store", "to_store", "qty"],
  },

  validate: async (input) => {
    if (String(input.from_store ?? "").toLowerCase() === String(input.to_store ?? "").toLowerCase()) {
      throw new Error("from_store and to_store must be different stores.");
    }
    const fromStore = await resolveStore(input.from_store);
    const toStore = await resolveStore(input.to_store);
    const fromProduct = await resolveProductAtStore(input.sku, fromStore);
    let toProduct;
    try {
      toProduct = await resolveProductAtStore(input.sku, toStore);
    } catch {
      throw new Error(`SKU '${input.sku}' doesn't exist at '${toStore.name}' yet. Add it to that store's catalog before transferring stock there.`);
    }
    const qty = positiveInt(input.qty, "qty");
    return {
      sku: fromProduct.sku, qty, unit_price: fromProduct.price, product_name: fromProduct.name,
      from_store: fromStore.name, from_store_id: fromStore.id, from_product_id: fromProduct.id,
      to_store: toStore.name, to_store_id: toStore.id, to_product_id: toProduct.id,
    };
  },

  apply: async (input, { user }) => {
    const prevFrom = await get("SELECT quantity FROM inventory WHERE product_id=? AND outlet_id=?", [input.from_product_id, input.from_store_id]);
    const newFromQty = (prevFrom?.quantity ?? 0) - input.qty;
    await run(
      `INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold) VALUES (?,?,?,5)
       ON CONFLICT(product_id,outlet_id) DO UPDATE SET quantity=excluded.quantity, updated_at=CURRENT_TIMESTAMP`,
      [input.from_product_id, input.from_store_id, newFromQty]
    );
    await run(
      "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user) VALUES (?,?,?,?,?)",
      [input.from_product_id, input.from_store_id, -input.qty, `Transfer to ${input.to_store}`, user]
    );

    const prevTo = await get("SELECT quantity FROM inventory WHERE product_id=? AND outlet_id=?", [input.to_product_id, input.to_store_id]);
    const newToQty = (prevTo?.quantity ?? 0) + input.qty;
    await run(
      `INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold) VALUES (?,?,?,5)
       ON CONFLICT(product_id,outlet_id) DO UPDATE SET quantity=excluded.quantity, updated_at=CURRENT_TIMESTAMP`,
      [input.to_product_id, input.to_store_id, newToQty]
    );
    await run(
      "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user) VALUES (?,?,?,?,?)",
      [input.to_product_id, input.to_store_id, input.qty, `Transfer from ${input.from_store}`, user]
    );

    return { sku: input.sku, qty: input.qty, from_store: input.from_store, to_store: input.to_store };
  },
};
