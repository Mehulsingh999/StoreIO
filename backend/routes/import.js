// backend/routes/import.js
const router = require("express").Router();
const multer = require("multer");
const XLSX   = require("xlsx");
const { parse: parseCsv } = require("csv-parse/sync");
const { run, get, batch } = require("../db/database");
const { auth }            = require("../middleware/auth");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// ── Helpers ──────────────────────────────────────────────────────────────────
const getOrCreate = async (table, whereClause, whereParams, insertSql, insertParams) => {
  const ex = await get(`SELECT id FROM ${table} WHERE ${whereClause}`, whereParams);
  if (ex) return ex.id;
  const r = await run(insertSql, insertParams);
  return r.lastInsertRowid;
};

const getField = (row, ...keys) =>
  String(keys.reduce((v, k) => v || row[k] || row[k.toUpperCase()] || row[k.toLowerCase()] || "", "") || "").trim();

// ── POST /api/import/excel ───────────────────────────────────────────────────
router.post("/excel", auth, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  let rows;
  try {
    const wb = XLSX.read(req.file.buffer, { type: "buffer" });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  } catch {
    return res.status(400).json({ error: "Could not parse Excel file" });
  }

  if (!rows.length) return res.status(400).json({ error: "Empty sheet" });

  const results = { imported: 0, skipped: 0, errors: [] };

  // batch() defers all DB persists and writes disk ONCE at the end
  await batch(async () => {
    for (const [idx, row] of rows.entries()) {
      try {
        const outletName = getField(row, "outlet");
        const prodName   = getField(row, "product");
        const cat1       = getField(row, "category");
        const cat2       = getField(row, "subcategory");
        const cat3       = getField(row, "sub_subcategory");
        const price      = parseFloat(getField(row, "price"))  || 0;
        const qty        = parseInt(getField(row, "quantity"))  || 0;
        const sku        = getField(row, "sku") || null;

        if (!outletName || !prodName) { results.skipped++; continue; }

        const outletId = await getOrCreate(
          "outlets", "name=?", [outletName],
          "INSERT INTO outlets (name) VALUES (?)", [outletName]
        );

        let parentId = null;
        for (const catName of [cat1, cat2, cat3].filter(Boolean)) {
          parentId = await getOrCreate(
            "categories",
            "name=? AND parent_id IS ? AND outlet_id=?", [catName, parentId, outletId],
            "INSERT INTO categories (name,parent_id,outlet_id) VALUES (?,?,?)", [catName, parentId, outletId]
          );
        }

        if (!parentId) { results.skipped++; continue; }

        const ex = await get(
          "SELECT id FROM products WHERE name=? AND category_id=? AND outlet_id=?",
          [prodName, parentId, outletId]
        );

        let prodId;
        if (ex) {
          await run("UPDATE products SET price=?,sku=? WHERE id=?", [price, sku, ex.id]);
          prodId = ex.id;
        } else {
          const r = await run(
            "INSERT INTO products (name,category_id,outlet_id,price,sku) VALUES (?,?,?,?,?)",
            [prodName, parentId, outletId, price, sku]
          );
          prodId = r.lastInsertRowid;
        }

        await run(
          `INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold) VALUES (?,?,?,5)
           ON CONFLICT(product_id,outlet_id) DO UPDATE SET quantity=excluded.quantity, updated_at=CURRENT_TIMESTAMP`,
          [prodId, outletId, qty]
        );

        results.imported++;
      } catch (e) {
        results.errors.push(`Row ${idx + 2}: ${e.message}`);
      }
    }
  });

  res.json({ ...results, total: rows.length });
});

// ── POST /api/import/sales ───────────────────────────────────────────────────
// CSV columns: date, store, sku, qty, price. An optional `mapping` field
// (JSON: { canonicalName: actualCsvColumnName }) lets the UI's column-mapping
// step handle a POS export that uses different header names.
router.post("/sales", auth, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  let mapping = {};
  try { mapping = req.body.mapping ? JSON.parse(req.body.mapping) : {}; } catch { /* ignore bad mapping JSON, fall back to defaults */ }
  const col = (canonical) => mapping[canonical] || canonical;

  let rows;
  try {
    rows = parseCsv(req.file.buffer, { columns: true, skip_empty_lines: true, trim: true });
  } catch {
    return res.status(400).json({ error: "Could not parse CSV file" });
  }
  if (!rows.length) return res.status(400).json({ error: "Empty file" });

  const results = { imported: 0, skipped: 0, errors: [] };

  await batch(async () => {
    for (const [idx, row] of rows.entries()) {
      try {
        const storeName = String(row[col("store")] ?? "").trim();
        const sku       = String(row[col("sku")] ?? "").trim();
        const dateStr   = String(row[col("date")] ?? "").trim();
        const qty       = parseFloat(row[col("qty")]);
        const price     = parseFloat(row[col("price")]) || 0;

        if (!storeName || !sku || !dateStr || !Number.isFinite(qty)) { results.skipped++; continue; }

        const outlet = await get("SELECT id FROM outlets WHERE name=? COLLATE NOCASE", [storeName]);
        if (!outlet) { results.errors.push(`Row ${idx + 2}: unknown store '${storeName}'`); continue; }

        const product = await get("SELECT id FROM products WHERE sku=? COLLATE NOCASE AND outlet_id=?", [sku, outlet.id]);
        if (!product) { results.errors.push(`Row ${idx + 2}: unknown SKU '${sku}' at ${storeName}`); continue; }

        const saleRes = await run(
          "INSERT INTO sales (product_id,outlet_id,qty,unit_price,sale_date,source) VALUES (?,?,?,?,?,?)",
          [product.id, outlet.id, qty, price, dateStr, "csv"]
        );
        // Mirrored into restock_log, dated to the sale itself (not import
        // time) — the Restock Agent's days-of-cover math only reads
        // restock_log (see tools/getSales.js), so an imported sale that
        // never lands there can't count toward it.
        await run(
          "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user,created_at,source_sales_id) VALUES (?,?,?,?,?,?,?)",
          [product.id, outlet.id, -qty, "sale (csv import)", "csv-import", `${dateStr} 12:00:00`, saleRes.lastInsertRowid]
        );
        results.imported++;
      } catch (e) {
        results.errors.push(`Row ${idx + 2}: ${e.message}`);
      }
    }
  });

  res.json({ ...results, total: rows.length });
});

// GET /api/import/sales/columns — peeks at a CSV's header row, for the UI's
// column-mapping step, without importing anything.
router.post("/sales/preview", auth, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  try {
    const rows = parseCsv(req.file.buffer, { columns: true, skip_empty_lines: true, trim: true, to: 3 });
    res.json({ columns: rows.length ? Object.keys(rows[0]) : [], sample: rows });
  } catch {
    res.status(400).json({ error: "Could not parse CSV file" });
  }
});

// ── GET /api/import/template ─────────────────────────────────────────────────
router.get("/template", auth, (_, res) => {
  const ws = XLSX.utils.aoa_to_sheet([
    ["outlet", "category", "subcategory", "sub_subcategory", "product", "price", "quantity", "sku"],
    ["Main Store", "Beverages", "Coffee",  "",          "Dark Roast Blend",   14.99, 30, "BEV-COF-001"],
    ["Main Store", "Beverages", "Coffee",  "",          "Light Roast Blend",  12.99, 25, "BEV-COF-002"],
    ["Main Store", "Beverages", "Tea",     "",          "Green Tea Box",       9.99, 40, "BEV-TEA-001"],
    ["Main Store", "Snacks",    "Nuts",    "",          "Mixed Nuts 200g",    11.99, 20, "SNK-NUT-001"],
    ["Downtown",   "Beverages", "Juice",   "Cold Press", "Orange Pressed",    6.99,  15, ""],
    ["Downtown",   "Snacks",    "Chips",   "",          "Sea Salt Crisps",     4.99, 50, "SNK-CHP-001"],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Inventory");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  res.setHeader("Content-Disposition", "attachment; filename=inventory-template.xlsx");
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.send(buf);
});

module.exports = router;
