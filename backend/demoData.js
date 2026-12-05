// backend/demoData.js
// Everything to do with the "demo data" layer: a fixed, reproducible set of
// supplier/bill/approval/insight records built from the real sample dataset
// this app shipped with, flagged is_demo=1 so a presenter can wipe it clean
// (clearDemoData) or put it back (loadDemoData) without touching anything a
// real user typed in. Also tagKnownDemoData — the one-time startup migration
// that retroactively flags the specific rows that existed before is_demo did.
const { run, get, all, batch } = require("./db/database");

// ── One-time backfill (boot-time) ───────────────────────────────────────────
const DEMO_SUPPLIER_NAMES = ["Brightvale Distributors", "Northstar Beverage Co.", "Lone Star Personal Care"];
const DEMO_INVOICE_NUMBERS = ["INV-48213", "NB-20931", "INV-48277", "NB-21008"];

// Tags pre-existing rows created before is_demo existed — never inserts
// anything. Safe to run on every boot: every WHERE excludes rows already
// tagged, so once it's caught up this is a no-op.
const tagKnownDemoData = async () => {
  const supplierIds = [];
  for (const name of DEMO_SUPPLIER_NAMES) {
    await run("UPDATE suppliers SET is_demo = 1 WHERE name = ? AND is_demo = 0", [name]);
    const row = await get("SELECT id FROM suppliers WHERE name = ?", [name]);
    if (row) supplierIds.push(row.id);
  }
  if (supplierIds.length) {
    await run(`UPDATE supplier_prices SET is_demo = 1 WHERE supplier_id IN (${supplierIds.map(() => "?").join(",")}) AND is_demo = 0`, supplierIds);
    await run(`UPDATE insights SET is_demo = 1 WHERE type = 'repeated_overcharge' AND supplier_id IN (${supplierIds.map(() => "?").join(",")}) AND is_demo = 0`, supplierIds);
  }

  const billIds = [];
  for (const inv of DEMO_INVOICE_NUMBERS) {
    await run("UPDATE bills SET is_demo = 1 WHERE invoice_number = ? AND is_demo = 0", [inv]);
    const row = await get("SELECT id FROM bills WHERE invoice_number = ?", [inv]);
    if (row) billIds.push(row.id);
  }
  if (billIds.length) {
    await run(`UPDATE bill_lines SET is_demo = 1 WHERE bill_id IN (${billIds.map(() => "?").join(",")}) AND is_demo = 0`, billIds);
    const approvalRows = await all("SELECT id, payload FROM approvals WHERE is_demo = 0");
    for (const r of approvalRows) {
      let p;
      try { p = JSON.parse(r.payload); } catch { continue; }
      if (p.bill_id && billIds.includes(p.bill_id)) await run("UPDATE approvals SET is_demo = 1 WHERE id = ?", [r.id]);
    }
  }
};

// ── The reproducible demo fixture (Load / Clear) ────────────────────────────
const SUPPLIERS = [
  { name: "Brightvale Distributors", email: "orders@brightvale.example" },
  { name: "Northstar Beverage Co.", email: "billing@northstar.example" },
  { name: "Lone Star Personal Care", email: "ar@lonestarpc.example" },
];

// agreed: the supplier's agreed price on file. One row is deliberately below
// what the bill below charges, so the price audit flags an overcharge.
const SUPPLIER_PRICES = [
  { supplier: "Brightvale Distributors", sku: "SNK-NUT-001", agreed: 7.19 },
  { supplier: "Brightvale Distributors", sku: "SNK-CHP-001", agreed: 2.99 },
  { supplier: "Brightvale Distributors", sku: "SNK-CHP-002", agreed: 2.99 },
  { supplier: "Brightvale Distributors", sku: "SNK-BAR-001", agreed: 2.09 },
  { supplier: "Brightvale Distributors", sku: "SNK-CND-002", agreed: 3.59 },
  { supplier: "Brightvale Distributors", sku: "SNK-CND-001", agreed: 1.79 },
  { supplier: "Brightvale Distributors", sku: "SNK-CHP-003", agreed: 2.99 },
  { supplier: "Northstar Beverage Co.", sku: "BEV-COF-001", agreed: 8.99 },
  { supplier: "Northstar Beverage Co.", sku: "BEV-COF-003", agreed: 10.19 },
  { supplier: "Northstar Beverage Co.", sku: "BEV-TEA-001", agreed: 5.99 },
  { supplier: "Northstar Beverage Co.", sku: "BEV-ENR-001", agreed: 2.39 },
  { supplier: "Northstar Beverage Co.", sku: "BEV-ENR-002", agreed: 2.39 },
];

const BILLS = [
  {
    supplier: "Brightvale Distributors", store: "Richardson", invoice_number: "INV-48213",
    bill_date: "2026-12-01", status: "verified", model_used: "claude-haiku-4-5", escalated: false,
    subtotal: 504.96, tax: 41.66, total: 546.62,
    lines: [
      { description: "Mixed Nuts 200g", sku: "SNK-NUT-001", qty: 24, unit_price: 7.89, line_total: 189.36, overcharge_amount: 16.80 },
      { description: "Sea Salt Crisps 120g", sku: "SNK-CHP-001", qty: 36, unit_price: 2.99, line_total: 107.64, overcharge_amount: 0 },
      { description: "BBQ Chips 120g", sku: "SNK-CHP-002", qty: 36, unit_price: 2.99, line_total: 107.64, overcharge_amount: 0 },
      { description: "Chocolate Protein Bar", sku: "SNK-BAR-001", qty: 48, unit_price: 2.09, line_total: 100.32, overcharge_amount: 0 },
    ],
  },
  {
    supplier: "Northstar Beverage Co.", store: "Richardson", invoice_number: "NB-20931",
    bill_date: "2026-12-02", status: "needs_human", model_used: "claude-sonnet-4-6", escalated: true,
    ocrMismatchIndex: 1,
    subtotal: 363.16, tax: 29.96, total: 393.12,
    lines: [
      { description: "Dark Roast Blend 250g", sku: "BEV-COF-001", qty: 12, unit_price: 8.99, line_total: 107.88, overcharge_amount: 0 },
      { description: "Espresso Ground 200g", sku: "BEV-COF-003", qty: 12, unit_price: 11.29, line_total: 135.48, overcharge_amount: 13.20 },
      { description: "Green Tea Box 20 bags", sku: "BEV-TEA-001", qty: 20, unit_price: 5.99, line_total: 119.80, overcharge_amount: 0 },
    ],
  },
  {
    supplier: "Brightvale Distributors", store: "Downtown", invoice_number: "INV-48277",
    bill_date: "2026-12-03", status: "verified", model_used: "claude-haiku-4-5", escalated: false,
    subtotal: 251.06, tax: 20.71, total: 271.77,
    lines: [
      { description: "Dark Chocolate 100g", sku: "SNK-CND-002", qty: 30, unit_price: 3.59, line_total: 107.70, overcharge_amount: 0 },
      { description: "Gummy Bears 150g", sku: "SNK-CND-001", qty: 40, unit_price: 1.79, line_total: 71.60, overcharge_amount: 0 },
      { description: "Sour Cream Chips 120g", sku: "SNK-CHP-003", qty: 24, unit_price: 2.99, line_total: 71.76, overcharge_amount: 0 },
    ],
  },
  {
    supplier: "Northstar Beverage Co.", store: "Downtown", invoice_number: "NB-21008",
    bill_date: "2026-12-04", status: "verified", model_used: "claude-haiku-4-5", escalated: false,
    subtotal: 239.04, tax: 19.72, total: 258.76,
    lines: [
      { description: "Green Energy Can 250ml", sku: "BEV-ENR-001", qty: 48, unit_price: 2.39, line_total: 114.72, overcharge_amount: 0 },
      { description: "Zero Sugar Energy 250ml", sku: "BEV-ENR-002", qty: 48, unit_price: 2.59, line_total: 124.32, overcharge_amount: 9.60 },
    ],
  },
];

const DEMO_USER = "demo-seed";

const checksFor = (bill) => ({
  math: { pass: true, lineFailures: [] },
  ocr: bill.ocrMismatchIndex != null
    ? { pass: false, notVerified: false, results: [], mismatches: [bill.ocrMismatchIndex] }
    : { pass: true, notVerified: false, results: [], mismatches: [] },
  escalated: bill.escalated,
  modelUsed: bill.model_used,
});

const getOrCreateSupplier = async ({ name, email }) => {
  const existing = await get("SELECT id FROM suppliers WHERE name = ?", [name]);
  if (existing) { await run("UPDATE suppliers SET is_demo = 1 WHERE id = ?", [existing.id]); return existing.id; }
  const r = await run("INSERT INTO suppliers (name,email,is_demo) VALUES (?,?,1)", [name, email]);
  return r.lastInsertRowid;
};

const ensureSupplierPrice = async (supplierId, sku, agreed) => {
  const existing = await get("SELECT id FROM supplier_prices WHERE supplier_id = ? AND sku = ? COLLATE NOCASE", [supplierId, sku]);
  if (existing) return;
  await run("INSERT INTO supplier_prices (supplier_id,sku,agreed_price,is_demo) VALUES (?,?,?,1)", [supplierId, sku, agreed]);
};

// Loads the fixed demo dataset: 3 suppliers, their agreed prices, 4 bills
// (one needing human review, two with an overcharge), the receive/credit
// approvals those bills generate, and the resulting repeated-overcharge
// insight. Create-if-missing by name/invoice number, so running it again
// after a partial load (or with nothing changed) adds nothing twice.
const loadDemoData = async () => {
  const supplierIdByName = {};
  await batch(async () => {
    for (const s of SUPPLIERS) supplierIdByName[s.name] = await getOrCreateSupplier(s);
    for (const p of SUPPLIER_PRICES) await ensureSupplierPrice(supplierIdByName[p.supplier], p.sku, p.agreed);
  });

  const createdBillIds = [];
  for (const bill of BILLS) {
    const already = await get("SELECT id FROM bills WHERE invoice_number = ?", [bill.invoice_number]);
    if (already) continue;

    const store = await get("SELECT id FROM outlets WHERE name = ?", [bill.store]);
    if (!store) continue; // store doesn't exist in this catalog — skip rather than guess

    const supplierId = supplierIdByName[bill.supplier];
    await batch(async () => {
      const billRes = await run(
        `INSERT INTO bills (supplier_id,supplier_name_raw,invoice_number,bill_date,store_id,image_path,status,subtotal,tax,total,model_used,checks,created_by,is_demo)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1)`,
        [supplierId, bill.supplier, bill.invoice_number, bill.bill_date, store.id, "demo", bill.status,
         bill.subtotal, bill.tax, bill.total, bill.model_used, JSON.stringify(checksFor(bill)), DEMO_USER]
      );
      const billId = billRes.lastInsertRowid;
      createdBillIds.push(billId);

      const matchedLines = [];
      for (const line of bill.lines) {
        const product = await get("SELECT id FROM products WHERE sku = ? COLLATE NOCASE AND outlet_id = ?", [line.sku, store.id]);
        matchedLines.push({ ...line, product_id: product?.id ?? null });
        await run(
          `INSERT INTO bill_lines (bill_id,description,qty,unit_price,line_total,sku,product_id,overcharge_amount,is_demo)
           VALUES (?,?,?,?,?,?,?,?,1)`,
          [billId, line.description, line.qty, line.unit_price, line.line_total, line.sku, product?.id ?? null, line.overcharge_amount]
        );
      }

      const totalOvercharge = bill.lines.reduce((s, l) => s + l.overcharge_amount, 0);
      const overchargeLines = matchedLines.filter(l => l.overcharge_amount > 0);

      await run(
        "INSERT INTO approvals (type,payload,reason,status,created_by,is_demo) VALUES ('receive_bill',?,?,?,?,1)",
        [
          JSON.stringify({
            bill_id: billId, store_id: store.id, supplier_id: supplierId, supplier_name: bill.supplier,
            invoice_number: bill.invoice_number, total: bill.total,
            lines: matchedLines.map(l => ({ product_id: l.product_id, qty: l.qty, description: l.description })),
          }),
          `Bill #${billId} from ${bill.supplier} ready to receive`, "pending", DEMO_USER,
        ]
      );

      if (overchargeLines.length) {
        await run(
          "INSERT INTO approvals (type,payload,reason,status,created_by,is_demo) VALUES ('credit_request',?,?,?,?,1)",
          [
            JSON.stringify({
              bill_id: billId, store_id: store.id, supplier_id: supplierId, supplier_name: bill.supplier,
              invoice_number: bill.invoice_number, total_overcharge: Number(totalOvercharge.toFixed(2)),
              lines: overchargeLines.map(l => ({ description: l.description, sku: l.sku, qty: l.qty, unit_price: l.unit_price, overcharge_amount: l.overcharge_amount })),
            }),
            `$${totalOvercharge.toFixed(2)} in overcharges detected on bill #${billId}`, "pending", DEMO_USER,
          ]
        );
      }
    });
  }

  // The repeated-overcharge insight only makes sense once both Northstar
  // bills (with their overcharges) exist — recompute from what's on file
  // rather than hardcoding, so it still holds after a partial reload.
  const northstarId = supplierIdByName["Northstar Beverage Co."];
  const existingInsight = await get("SELECT id FROM insights WHERE type = 'repeated_overcharge' AND supplier_id = ?", [northstarId]);
  if (!existingInsight) {
    const creditRows = await all("SELECT payload FROM approvals WHERE type = 'credit_request'");
    let count = 0, total = 0;
    for (const r of creditRows) {
      let p;
      try { p = JSON.parse(r.payload); } catch { continue; }
      if (p.supplier_id === northstarId) { count++; total += p.total_overcharge || 0; }
    }
    if (count >= 2) {
      await run(
        "INSERT INTO insights (type,severity,supplier_id,impact_usd,explanation,is_demo) VALUES ('repeated_overcharge',?,?,?,?,1)",
        ["warning", northstarId, Number(total.toFixed(2)),
         `Northstar Beverage Co. has overcharged on ${count} bills in the last 90 days, totaling $${total.toFixed(2)}.`]
      );
    }
  }

  return { billsCreated: createdBillIds.length };
};

// Deletes every is_demo row across the 7 flagged tables. Nothing a real
// user created is touched — only rows loadDemoData or tagKnownDemoData
// marked is_demo=1.
const clearDemoData = async () => {
  const counts = {};
  for (const table of ["bill_lines", "approvals", "insights", "sales", "supplier_prices", "bills", "suppliers"]) {
    const row = await get(`SELECT COUNT(*) AS n FROM ${table} WHERE is_demo = 1`);
    counts[table] = row?.n ?? 0;
  }
  await batch(async () => {
    for (const table of ["bill_lines", "approvals", "insights", "sales", "supplier_prices", "bills", "suppliers"]) {
      await run(`DELETE FROM ${table} WHERE is_demo = 1`);
    }
  });
  return counts;
};

const demoStatus = async () => {
  for (const table of ["suppliers", "supplier_prices", "bills", "bill_lines", "sales", "approvals", "insights"]) {
    const row = await get(`SELECT COUNT(*) AS n FROM ${table} WHERE is_demo = 1`);
    if ((row?.n ?? 0) > 0) return { present: true };
  }
  return { present: false };
};

module.exports = { tagKnownDemoData, loadDemoData, clearDemoData, demoStatus };
