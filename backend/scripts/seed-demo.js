// backend/scripts/seed-demo.js
// Makes a live StoreIO instance demo-ready for screenshots. Safe to run
// against production and safe to run more than once: every step only adds
// data that's missing (by date, by name, or by invoice number) and never
// deletes or overwrites a real row. Run with: npm run seed:demo
//
// What it adds, in order:
//   1. 90 days of daily sales history for every existing product, at every
//      existing outlet — some fast sellers, some slow, seeded so a rerun
//      only fills in gaps instead of doubling up.
//   2. 3 suppliers with agreed prices (supplier_prices) on the products
//      backend/samples' bills reference, plus one deliberate price rise on
//      BEV-COF-001 so the Anomaly Watcher's price-creep check has something
//      real to find.
//   3. 4 of backend/samples' bills run through the REAL bill pipeline
//      (actual vision-model call) against whichever existing outlet already
//      carries the most of those bills' SKUs — one of them (02-acme-
//      overcharge) is priced above the agreed rate on purpose.
//   4. The Restock Agent and Anomaly Watcher, run once each, so Approvals
//      and Insights have real items instead of empty states.
//
// Requires ANTHROPIC_API_KEY to be set for step 3 (bill reads) and for the
// one-sentence explanations in steps 3-4 — if it's missing or invalid,
// those steps are skipped with a warning and steps 1-2 still complete.
require("../loadEnv").loadEnv();
const fs = require("fs");
const path = require("path");
const { dbReady, run, get, all, batch } = require("../db/database");

const DAYS_BACK = 90;

// ── Deterministic PRNG — seeded per product id, so a rerun regenerates the
// exact same history for any date it hasn't already filled in. ─────────────
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dateNDaysAgo = (n) => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

// ── Step 1: sales history ───────────────────────────────────────────────────
const seedSalesHistory = async () => {
  const products = await all("SELECT id, outlet_id, price FROM products");
  let rowsAdded = 0;

  await batch(async () => {
    for (const p of products) {
      const rand = mulberry32(p.id * 2654435761);
      const r0 = rand();
      // ~30% slow sellers, ~50% medium, ~20% fast — fixed per product by its own seed.
      const baseVelocity = r0 < 0.3 ? 0.1 + rand() * 0.5 : r0 < 0.8 ? 0.6 + rand() * 1.4 : 2 + rand() * 4;

      const existingDates = new Set(
        (await all("SELECT DISTINCT sale_date FROM sales WHERE product_id=? AND outlet_id=?", [p.id, p.outlet_id]))
          .map(r => r.sale_date)
      );

      for (let n = DAYS_BACK; n >= 1; n--) {
        const date = dateNDaysAgo(n);
        if (existingDates.has(date)) continue;
        const noise = 0.5 + rand(); // 0.5x - 1.5x day-to-day variation
        const qty = Math.round(baseVelocity * noise);
        if (qty <= 0) continue; // slow sellers get real zero-sale days, not padded
        const ts = `${date} 12:00:00`;
        await run(
          "INSERT INTO sales (product_id,outlet_id,qty,unit_price,sale_date,source,created_at) VALUES (?,?,?,?,?,?,?)",
          [p.id, p.outlet_id, qty, p.price, date, "seed", ts]
        );
        await run(
          "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user,created_at) VALUES (?,?,?,?,?,?)",
          [p.id, p.outlet_id, -qty, "demo sale (seed-demo.js)", "seed-demo", ts]
        );
        rowsAdded++;
      }
    }
  });

  return { productsCovered: products.length, rowsAdded };
};

// ── Step 2: suppliers + agreed prices ───────────────────────────────────────
// Prices match backend/samples/generate.js exactly, so sample 02's $11.00
// Dark Roast Blend line reads as a real overcharge against Acme's $9.50.
const ACME_PRICES = {
  "BEV-COF-001": 9.50, "BEV-COF-002": 8.00, "BEV-TEA-001": 7.00,
  "SNK-NUT-001": 11.00, "SNK-CHP-001": 5.50,
};
// Secondary suppliers quoting on a couple of the same SKUs — gives the
// Restock Agent real alternatives to pick a cheapest-supplier from.
const OTHER_SUPPLIER_PRICES = {
  "Northside Produce": { "BEV-TEA-001": 6.80, "SNK-NUT-001": 10.75 },
  "Smallshop Distributors": { "SNK-CHP-001": 5.75, "BEV-COF-002": 8.25 },
};

const findOrCreateSupplier = async (name) => {
  const existing = await get("SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE", [name]);
  if (existing) return existing.id;
  const r = await run("INSERT INTO suppliers (name) VALUES (?)", [name]);
  return r.lastInsertRowid;
};

const ensureAgreedPrice = async (supplierId, sku, price, effectiveDate) => {
  const existing = await get(
    "SELECT id FROM supplier_prices WHERE supplier_id = ? AND sku = ? COLLATE NOCASE AND effective_date = ?",
    [supplierId, sku, effectiveDate]
  );
  if (existing) return false;
  await run(
    "INSERT INTO supplier_prices (supplier_id,sku,agreed_price,effective_date) VALUES (?,?,?,?)",
    [supplierId, sku, price, effectiveDate]
  );
  return true;
};

const dateDaysAgo = (n) => dateNDaysAgo(n);

const seedSuppliers = async () => {
  let added = 0;

  const acmeId = await findOrCreateSupplier("Acme Wholesale");
  // An earlier, lower price for BEV-COF-001 so the Anomaly Watcher's
  // price-creep check (>10% rise within 90 days) has a real event to find.
  if (await ensureAgreedPrice(acmeId, "BEV-COF-001", 8.20, dateDaysAgo(89))) added++;
  for (const [sku, price] of Object.entries(ACME_PRICES)) {
    if (await ensureAgreedPrice(acmeId, sku, price, dateDaysAgo(85))) added++;
  }

  for (const [supplierName, prices] of Object.entries(OTHER_SUPPLIER_PRICES)) {
    const supplierId = await findOrCreateSupplier(supplierName);
    for (const [sku, price] of Object.entries(prices)) {
      if (await ensureAgreedPrice(supplierId, sku, price, dateDaysAgo(80))) added++;
    }
  }

  return { suppliers: 1 + Object.keys(OTHER_SUPPLIER_PRICES).length, pricesAdded: added };
};

// ── Step 3: demo bills through the real pipeline ────────────────────────────
const BILL_SAMPLES = ["01-acme-clean", "02-acme-overcharge", "03-northside-new-product", "04-acme-bigorder"];
const BILL_SKUS = Object.keys(ACME_PRICES);

// Picks whichever existing outlet already stocks the most of the bill
// samples' SKUs, so matchLine() in the real pipeline actually resolves
// products instead of flagging everything as new.
const pickBillOutlet = async () => {
  const rows = await all(
    `SELECT outlet_id, COUNT(*) AS n FROM products
     WHERE sku IN (${BILL_SKUS.map(() => "?").join(",")})
     GROUP BY outlet_id ORDER BY n DESC LIMIT 1`,
    BILL_SKUS
  );
  if (!rows.length) return null;
  const outlet = await get("SELECT id, name FROM outlets WHERE id = ?", [rows[0].outlet_id]);
  return outlet ? { ...outlet, matchedSkus: rows[0].n } : null;
};

const seedBills = async (apiKey) => {
  const outlet = await pickBillOutlet();
  if (!outlet) {
    return { skipped: true, reason: "No existing outlet carries any of the bill samples' SKUs — add products first." };
  }

  const { processBill } = require("../bills/pipeline");
  const samplesDir = path.join(__dirname, "..", "samples");
  const results = [];

  for (const file of BILL_SAMPLES) {
    const jsonPath = path.join(samplesDir, `${file}.json`);
    const pngPath = path.join(samplesDir, `${file}.png`);
    const meta = JSON.parse(fs.readFileSync(jsonPath, "utf8"));

    const already = await get("SELECT id, status FROM bills WHERE invoice_number = ?", [meta.invoice_number]);
    if (already) {
      results.push({ file, skipped: true, billId: already.id, status: already.status });
      continue;
    }

    const imageBuffer = fs.readFileSync(pngPath);
    const filename = `seed-${file}.png`;
    const billsDir = path.resolve(path.dirname(process.env.DB_PATH || "/data/store.db"), "bills");
    fs.mkdirSync(billsDir, { recursive: true });
    fs.writeFileSync(path.join(billsDir, filename), imageBuffer);

    try {
      const result = await processBill({
        imageBuffer, mediaType: "image/png", imagePath: path.join("bills", filename),
        storeId: outlet.id, apiKey, user: "seed-demo",
      });
      results.push({ file, ...result });
    } catch (e) {
      results.push({ file, error: e.message });
    }
  }

  return { outlet: outlet.name, outletId: outlet.id, results };
};

// ── Step 4: run the agents once ─────────────────────────────────────────────
const runAgentsOnce = async (apiKey) => {
  const { runRestockAgent } = require("../agents/restock");
  const { runAnomalyWatcher } = require("../agents/anomaly");
  const restock = await runRestockAgent({ apiKey });
  const anomaly = await runAnomalyWatcher({ apiKey });
  return { restock, anomaly };
};

// ── Today-page-equivalent summary (same queries as routes/dashboard.js) ────
const summarize = async () => {
  const creditRows = await all("SELECT payload, created_at FROM approvals WHERE type='credit_request'");
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  let moneyCaughtMonth = 0, overchargesFound = 0;
  for (const r of creditRows) {
    try {
      const p = JSON.parse(r.payload);
      overchargesFound++;
      if (new Date(r.created_at) >= monthStart) moneyCaughtMonth += p.total_overcharge || 0;
    } catch { /* ignore malformed payload */ }
  }
  const [billsChecked, approvalsWaiting, itemsLow] = await Promise.all([
    get("SELECT COUNT(*) AS c FROM bills"),
    get("SELECT COUNT(*) AS c FROM approvals WHERE status='pending'"),
    get("SELECT COUNT(*) AS c FROM inventory WHERE quantity <= low_stock_threshold"),
  ]);
  return {
    moneyCaughtMonth: Number(moneyCaughtMonth.toFixed(2)),
    billsChecked: billsChecked.c, overchargesFound, approvalsWaiting: approvalsWaiting.c, itemsLow: itemsLow.c,
  };
};

const main = async () => {
  await dbReady;
  const apiKey = process.env.ANTHROPIC_API_KEY;

  console.log("── Step 1: sales history ──────────────────────────────");
  console.log(await seedSalesHistory());

  console.log("── Step 2: suppliers + agreed prices ──────────────────");
  console.log(await seedSuppliers());

  console.log("── Step 3: demo bills ──────────────────────────────────");
  if (!apiKey) {
    console.warn("⚠️  ANTHROPIC_API_KEY not set — skipping bill processing (needs a real vision-model call).");
  } else {
    console.log(JSON.stringify(await seedBills(apiKey), null, 2));
  }

  console.log("── Step 4: Restock Agent + Anomaly Watcher ─────────────");
  if (!apiKey) {
    console.warn("⚠️  ANTHROPIC_API_KEY not set — agents will run with rule-based reasons only (no phrased explanations).");
  }
  console.log(JSON.stringify(await runAgentsOnce(apiKey), null, 2));

  console.log("── Today page after seeding ────────────────────────────");
  console.log(await summarize());
};

// Writes outside batch() persist on a 16ms debounce — give it a moment to
// flush before the process exits, or the last few rows are silently lost.
main()
  .then(() => setTimeout(() => process.exit(0), 100))
  .catch(e => { console.error("seed-demo failed:", e); setTimeout(() => process.exit(1), 100); });
