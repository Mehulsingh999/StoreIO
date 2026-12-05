// backend/tests/restockIntegration.test.js
// Deliberately uses the REAL database module, not a mock. This test exists
// to catch the exact regression that motivated it: imported sales living in
// `sales` while the Restock Agent's days-of-cover math reads only
// `restock_log` (see SOLD_30D_SQL in agents/restock.js). A mocked db.all
// would just return whatever this file told it to and couldn't catch that
// kind of table/query mismatch — only a real SQL query can.
const path = require("path");
const fs = require("fs");
const os = require("os");

const DB_PATH = path.join(os.tmpdir(), `storeio-restock-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
process.env.DB_PATH = DB_PATH;

const { dbReady, run, get, batch } = require("../db/database");
const { runRestockAgent } = require("../agents/restock");

afterAll(() => { try { fs.unlinkSync(DB_PATH); } catch { /* best effort */ } });

describe("Restock Agent sees sales imported via CSV", () => {
  let downtown, productId;

  beforeAll(async () => {
    await dbReady;
    await batch(async () => {
      await run("INSERT INTO outlets (name) VALUES ('Test Downtown')");
      downtown = (await get("SELECT id FROM outlets WHERE name='Test Downtown'")).id;

      await run("INSERT INTO categories (name,outlet_id) VALUES ('Coffee',?)", [downtown]);
      const cat = (await get("SELECT id FROM categories WHERE outlet_id=?", [downtown])).id;

      await run(
        "INSERT INTO products (name,category_id,outlet_id,price,sku) VALUES (?,?,?,?,?)",
        ["Dark Roast Test", cat, downtown, 10, "TEST-SKU-001"]
      );
      productId = (await get("SELECT id FROM products WHERE sku='TEST-SKU-001'")).id;

      // Low on hand (5 units) with no sales yet -> plenty of days of cover
      // (sold30d=0 means Infinity days of cover), so the agent should not
      // act until the imported sale below brings the velocity up.
      await run("INSERT INTO inventory (product_id,outlet_id,quantity) VALUES (?,?,?)", [productId, downtown, 5]);

      await run("INSERT INTO suppliers (name) VALUES ('Test Supplier')");
      const supplierId = (await get("SELECT id FROM suppliers WHERE name='Test Supplier'")).id;
      await run(
        "INSERT INTO supplier_prices (supplier_id,sku,agreed_price,effective_date) VALUES (?,?,?,date('now'))",
        [supplierId, "TEST-SKU-001", 9]
      );

      // Simulate what routes/import.js now does on every CSV import: write
      // the sale AND mirror it into restock_log, dated to the sale itself.
      const today = new Date().toISOString().slice(0, 10);
      const saleRes = await run(
        "INSERT INTO sales (product_id,outlet_id,qty,unit_price,sale_date,source) VALUES (?,?,?,?,?,?)",
        [productId, downtown, 30, 10, today, "csv"]
      );
      await run(
        "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user,created_at,source_sales_id) VALUES (?,?,?,?,?,?,?)",
        [productId, downtown, -30, "sale (csv import)", "csv-import", `${today} 12:00:00`, saleRes.lastInsertRowid]
      );
    });
  });

  test("the imported sale brings the product under 7 days of cover, so the agent orders from the cheapest supplier", async () => {
    const result = await runRestockAgent({});
    const proposal = result.proposals.find(p => p.sku === "TEST-SKU-001");
    expect(proposal).toBeDefined();
    expect(proposal.action).toBe("order");
    expect(proposal.supplier).toBe("Test Supplier");
  });

  test("running the agent again does not create a duplicate pending proposal for the same product", async () => {
    const second = await runRestockAgent({});
    const dup = second.proposals.filter(p => p.sku === "TEST-SKU-001");
    expect(dup.length).toBe(0);
  });
});

describe("Restock Agent prefers a transfer when another store has surplus", () => {
  let lowStore, surplusStore, productId;

  beforeAll(async () => {
    await dbReady;
    await batch(async () => {
      await run("INSERT INTO outlets (name) VALUES ('Test Low')");
      lowStore = (await get("SELECT id FROM outlets WHERE name='Test Low'")).id;
      await run("INSERT INTO outlets (name) VALUES ('Test Surplus')");
      surplusStore = (await get("SELECT id FROM outlets WHERE name='Test Surplus'")).id;

      await run("INSERT INTO categories (name,outlet_id) VALUES ('Snacks',?)", [lowStore]);
      const catLow = (await get("SELECT id FROM categories WHERE outlet_id=?", [lowStore])).id;
      await run("INSERT INTO categories (name,outlet_id) VALUES ('Snacks',?)", [surplusStore]);
      const catSurplus = (await get("SELECT id FROM categories WHERE outlet_id=?", [surplusStore])).id;

      await run("INSERT INTO products (name,category_id,outlet_id,price,sku) VALUES (?,?,?,?,?)", ["Chips Test", catLow, lowStore, 5, "TEST-SKU-002"]);
      productId = (await get("SELECT id FROM products WHERE sku='TEST-SKU-002' AND outlet_id=?", [lowStore])).id;
      await run("INSERT INTO inventory (product_id,outlet_id,quantity) VALUES (?,?,?)", [productId, lowStore, 3]);

      await run("INSERT INTO products (name,category_id,outlet_id,price,sku) VALUES (?,?,?,?,?)", ["Chips Test", catSurplus, surplusStore, 5, "TEST-SKU-002"]);
      const surplusProductId = (await get("SELECT id FROM products WHERE sku='TEST-SKU-002' AND outlet_id=?", [surplusStore])).id;
      // Lots on hand, no sales at all -> Infinity days of cover -> qualifies as a donor (>21 days).
      await run("INSERT INTO inventory (product_id,outlet_id,quantity) VALUES (?,?,?)", [surplusProductId, surplusStore, 500]);

      const today = new Date().toISOString().slice(0, 10);
      const saleRes = await run(
        "INSERT INTO sales (product_id,outlet_id,qty,unit_price,sale_date,source) VALUES (?,?,?,?,?,?)",
        [productId, lowStore, 20, 5, today, "csv"]
      );
      await run(
        "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user,created_at,source_sales_id) VALUES (?,?,?,?,?,?,?)",
        [productId, lowStore, -20, "sale (csv import)", "csv-import", `${today} 12:00:00`, saleRes.lastInsertRowid]
      );
    });
  });

  test("transfers from the surplus store instead of ordering", async () => {
    const result = await runRestockAgent({});
    const proposal = result.proposals.find(p => p.sku === "TEST-SKU-002");
    expect(proposal).toBeDefined();
    expect(proposal.action).toBe("transfer");
    expect(proposal.fromStore).toBe("Test Surplus");
  });
});
