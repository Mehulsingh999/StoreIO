// backend/scripts/importFavoritaDemo.js
// Loads a slice of Kaggle's Favorita "Store Sales - Time Series Forecasting" data into StoreIO as
// DEMO data, so the Analytics page has real sales history to work with locally.
//
//   node scripts/importFavoritaDemo.js "C:\path\to\store-sales-time-series-forecasting"
//   node scripts/importFavoritaDemo.js <folder> --stores 44,9,1 --days 400
//   node scripts/importFavoritaDemo.js --clear
//
// Stop the backend first (it holds the database in memory and would overwrite these changes).
//
// What it creates, all removable with --clear:
//   outlets   "Favorita #<n> <city> (demo)"       one per Favorita store
//   products  one per product family (33), SKU FAV-<FAMILY>, price 0 (Favorita has no prices)
//   sales     real daily Favorita sales, is_demo = 1, source 'favorita-demo', unit_price 0
//   inventory GENERATED stock levels (Favorita has none): 2-25 days of recent average sales,
//             fixed random seed, so stock alerts and reorder quantities have something to work on.
const fs = require("fs");
const path = require("path");
const { parse } = require("csv-parse");
require("../loadEnv").loadEnv();
const { run, get, all, batch, dbReady } = require("../db/database");

const SUFFIX = "(demo)";
const SOURCE = "favorita-demo";

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };

// Small seeded random number generator, so generated stock levels are the same every run.
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

async function clearDemo() {
  const outlets = await all(`SELECT id, name FROM outlets WHERE name LIKE 'Favorita #%' AND name LIKE '%${SUFFIX}'`);
  if (!outlets.length) return console.log("No Favorita demo outlets found.");
  const ids = outlets.map((o) => o.id);
  const q = ids.map(() => "?").join(",");
  await batch(async () => {
    await run(`DELETE FROM restock_log WHERE source_sales_id IN (SELECT id FROM sales WHERE outlet_id IN (${q}) AND source = '${SOURCE}')`, ids);
    await run(`DELETE FROM sales WHERE outlet_id IN (${q}) AND source = '${SOURCE}'`, ids);
    await run(`DELETE FROM inventory WHERE outlet_id IN (${q})`, ids);
    await run(`DELETE FROM products WHERE outlet_id IN (${q})`, ids);
    await run(`DELETE FROM categories WHERE outlet_id IN (${q})`, ids);
    await run(`DELETE FROM outlets WHERE id IN (${q})`, ids);
  });
  console.log(`Removed ${outlets.length} Favorita demo outlet(s): ${outlets.map((o) => o.name).join(", ")}`);
}

// Quote-aware CSV streaming (train.csv has quoted fields with embedded commas, e.g.
// "LIQUOR,WINE,BEER" for family — a naive split(",") would misalign every column after that).
function readCsv(file, onRow) {
  return new Promise((resolve, reject) => {
    const parser = fs.createReadStream(file).pipe(parse({ columns: true }));
    parser.on("readable", () => { let r; while ((r = parser.read()) !== null) onRow(r); });
    parser.on("error", reject);
    parser.on("end", resolve);
  });
}

async function importDemo(folder) {
  for (const f of ["train.csv", "stores.csv"]) {
    if (!fs.existsSync(path.join(folder, f))) throw new Error(`${f} not found in ${folder}`);
  }
  const storeNbrs = opt("--stores", "44,9,1").split(",").map(Number);
  const days = Number(opt("--days", 400));

  const stores = new Map();
  await readCsv(path.join(folder, "stores.csv"), (r) => stores.set(Number(r.store_nbr), r));

  // Pass 1: find the last date; pass 2 keeps only our stores and the last `days` days.
  let last = "";
  await readCsv(path.join(folder, "train.csv"), (r) => { if (r.date > last) last = r.date; });
  const d = new Date(last + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - days + 1);
  const first = d.toISOString().slice(0, 10);
  const rows = [];
  await readCsv(path.join(folder, "train.csv"), (r) => {
    const s = Number(r.store_nbr);
    if (storeNbrs.includes(s) && r.date >= first) rows.push({ s, family: r.family, date: r.date, qty: Number(r.sales) });
  });
  if (!rows.length) throw new Error("No rows matched those stores and dates.");

  const existing = await get(`SELECT COUNT(*) AS n FROM outlets WHERE name LIKE 'Favorita #%' AND name LIKE '%${SUFFIX}'`);
  if (existing.n) throw new Error("Favorita demo outlets already exist. Run with --clear first.");

  const random = rng(42);
  const families = [...new Set(rows.map((r) => r.family))].sort();
  let salesCount = 0;
  await batch(async () => {
    for (const s of storeNbrs) {
      const info = stores.get(s) || { city: "Ecuador" };
      const outlet = await run("INSERT INTO outlets (name, address) VALUES (?, ?)",
        [`Favorita #${s} ${info.city} ${SUFFIX}`, `${info.city}, ${info.state || ""} (Kaggle Favorita demo data)`]);
      const oid = outlet.lastInsertRowid;
      for (const fam of families) {
        const sku = "FAV-" + fam.replace(/[^A-Z0-9]+/gi, "-").toUpperCase();
        const name = fam.charAt(0) + fam.slice(1).toLowerCase();
        // One category per Favorita family (not one blanket category), so "which category" questions
        // are actually answerable — Favorita's family IS the category, it just arrives as a product field.
        const cat = await run("INSERT INTO categories (name, outlet_id) VALUES (?, ?)", [name, oid]);
        const p = await run("INSERT INTO products (name, category_id, outlet_id, price, sku) VALUES (?,?,?,?,?)",
          [name, cat.lastInsertRowid, oid, 0, sku]);
        const pid = p.lastInsertRowid;
        const mine = rows.filter((r) => r.s === s && r.family === fam);
        for (const r of mine) {
          if (r.qty <= 0) continue;
          const sale = await run(
            "INSERT INTO sales (product_id, outlet_id, qty, unit_price, sale_date, source, is_demo) VALUES (?,?,?,?,?,?,1)",
            [pid, oid, r.qty, 0, r.date, SOURCE]);
          await run(
            "INSERT INTO restock_log (product_id, outlet_id, qty_added, note, by_user, created_at, source_sales_id) VALUES (?,?,?,?,?,?,?)",
            [pid, oid, -r.qty, "sale (Favorita demo)", "system", `${r.date} 12:00:00`, sale.lastInsertRowid]);
          salesCount++;
        }
        const recent = mine.slice(-28).map((r) => r.qty);
        const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
        const daysOfStock = 2 + random() * 23;
        await run("INSERT INTO inventory (product_id, outlet_id, quantity, low_stock_threshold) VALUES (?,?,?,?)",
          [pid, oid, Math.round(avg * daysOfStock), Math.max(1, Math.round(avg * 3))]);
      }
    }
  });
  console.log(`Imported ${storeNbrs.length} Favorita stores x ${families.length} families, ${first} to ${last}: ${salesCount} sales rows (is_demo=1).`);
  console.log("Stock levels are GENERATED (Favorita has none). Remove everything with: node scripts/importFavoritaDemo.js --clear");
}

(async () => {
  await dbReady;
  try {
    if (args.includes("--clear")) await clearDemo();
    else if (args[0] && !args[0].startsWith("--")) await importDemo(args[0]);
    else console.log('Usage: node scripts/importFavoritaDemo.js "<folder with train.csv>" [--stores 44,9,1] [--days 400] | --clear');
  } catch (e) {
    console.error("Error:", e.message);
    process.exitCode = 1;
  }
})();
