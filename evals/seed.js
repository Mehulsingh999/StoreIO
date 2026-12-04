// evals/seed.js
// Builds a small, fully deterministic dataset so the 20 copilot questions in
// questions.json have hand-computable expected numbers. Must be required
// AFTER process.env.DB_PATH is set to the eval DB file (first require of
// db/database.js wins). Safe to call repeatedly — wipes and rebuilds.
const fs = require("fs");

const seed = async () => {
  const dbPath = process.env.DB_PATH;
  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

  const { run, get, dbReady, batch } = require("../backend/db/database");
  await dbReady;

  let north, south, billgate;
  await batch(async () => {
    await run("INSERT INTO outlets (name) VALUES ('Northgate')");
    await run("INSERT INTO outlets (name) VALUES ('Southgate')");
    await run("INSERT INTO outlets (name) VALUES ('Billgate')");
    north = (await get("SELECT id FROM outlets WHERE name='Northgate'")).id;
    south = (await get("SELECT id FROM outlets WHERE name='Southgate'")).id;
    billgate = (await get("SELECT id FROM outlets WHERE name='Billgate'")).id;

    const mkCat = async (name, outletId) => {
      await run("INSERT INTO categories (name,outlet_id) VALUES (?,?)", [name, outletId]);
      return (await get("SELECT id FROM categories WHERE name=? AND outlet_id=?", [name, outletId])).id;
    };
    const coffeeN = await mkCat("Coffee", north), teaN = await mkCat("Tea", north), snackN = await mkCat("Snacks", north);
    const coffeeS = await mkCat("Coffee", south), teaS = await mkCat("Tea", south), snackS = await mkCat("Snacks", south);

    const mkProduct = async (name, sku, categoryId, outletId, price, qty, threshold = 5) => {
      await run("INSERT INTO products (name,category_id,outlet_id,price,sku) VALUES (?,?,?,?,?)", [name, categoryId, outletId, price, sku]);
      const id = (await get("SELECT id FROM products WHERE sku=? AND outlet_id=?", [sku, outletId])).id;
      await run("INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold) VALUES (?,?,?,?)", [id, outletId, qty, threshold]);
      return id;
    };

    // Names deliberately distinct from backend/samples/*.json's line items
    // (that's a SEPARATE fixture sharing this DB file) — a real invoice with
    // no printed SKU falls back to fuzzy name matching, and these two
    // fixtures colliding on names like "Dark Roast Blend" caused the bill
    // eval to match the wrong product and audit against the wrong price.
    const darkRoastN = await mkProduct("Highland Coffee", "DR-001", coffeeN, north, 10.00, 50);
    const greenTeaN  = await mkProduct("Jasmine Tea Tin", "GT-001", teaN, north, 8.00, 5);
    await mkProduct("Trail Mix Pouch", "MN-001", snackN, north, 6.00, 30);

    await mkProduct("Highland Coffee", "DR-001", coffeeS, south, 10.50, 100);
    await mkProduct("Jasmine Tea Tin", "GT-001", teaS, south, 8.50, 40);
    await mkProduct("Pretzel Rounds", "SC-001", snackS, south, 4.00, 3);

    // Sales history (restock_log negative deltas = "sold"), all within 30 days.
    const sell = (productId, outletId, qty) =>
      run("INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user) VALUES (?,?,?,?,?)",
        [productId, outletId, -qty, "eval seed sale", "eval"]);
    await sell(darkRoastN, north, 30); // 30/30 days = 1/day -> 50 days of cover
    await sell(greenTeaN, north, 50);  // 50/30 days = 1.667/day -> 5/1.667 = 3 days of cover

    // Chat fixture's own supplier — kept separate from "Acme Wholesale"
    // (the bill samples' supplier) so the two fixtures share no state at all.
    await run("INSERT INTO suppliers (name) VALUES ('Northgate Distributors')");
    const supplierId = (await get("SELECT id FROM suppliers WHERE name='Northgate Distributors'")).id;
    await run("INSERT INTO supplier_prices (supplier_id,sku,agreed_price,effective_date) VALUES (?,?,?,date('now','-80 days'))", [supplierId, "DR-001", 8.00]);
    await run("INSERT INTO supplier_prices (supplier_id,sku,agreed_price,effective_date) VALUES (?,?,?,date('now','-1 days'))", [supplierId, "DR-001", 9.00]);
    await run(
      "INSERT INTO insights (type,severity,store_id,sku,supplier_id,impact_usd,explanation) VALUES (?,?,?,?,?,?,?)",
      ["price_creep", "warning", null, "DR-001", supplierId, 1.00, "Northgate Distributors' price for DR-001 rose 12.5% over the last 90 days."]
    );

    // backend/samples/*.json's own supplier + agreed prices, so the bill
    // eval's overcharge detection has a real reference price to check
    // against (sample 02 bills BEV-COF-001 at $11 vs this $9.50 agreed).
    await run("INSERT INTO suppliers (name) VALUES ('Acme Wholesale')");
    const billSupplierId = (await get("SELECT id FROM suppliers WHERE name='Acme Wholesale'")).id;
    const billSkuPrices = {
      "BEV-COF-001": 9.50, "BEV-COF-002": 8.00, "BEV-TEA-001": 7.00,
      "SNK-NUT-001": 11.00, "SNK-CHP-001": 5.50,
    };
    for (const [sku, price] of Object.entries(billSkuPrices)) {
      await run("INSERT INTO supplier_prices (supplier_id,sku,agreed_price,effective_date) VALUES (?,?,?,date('now','-85 days'))", [billSupplierId, sku, price]);
    }

    // A dedicated store carrying the bill samples' own catalog (name + SKU
    // exactly as backend/samples/generate.js wrote them), so the pipeline's
    // fuzzy-match step actually resolves a SKU to audit against. Deliberately
    // excludes "Organic Bananas (case)" and "Orange Pressed Juice" — those
    // two are the samples' intentional "new product" (unmatched) cases.
    const billCat = await mkCat("Bill Catalog", billgate);
    const billCatalog = [
      ["Dark Roast Blend", "BEV-COF-001"], ["Light Roast Blend", "BEV-COF-002"],
      ["Green Tea Box", "BEV-TEA-001"], ["Mixed Nuts 200g", "SNK-NUT-001"], ["Sea Salt Crisps", "SNK-CHP-001"],
    ];
    for (const [name, sku] of billCatalog) {
      await mkProduct(name, sku, billCat, billgate, billSkuPrices[sku], 1000); // generous stock, no sales history
    }
  });

  return { north, south, billgate };
};

module.exports = { seed };
