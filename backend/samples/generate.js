// backend/samples/generate.js
// Generates 5 synthetic (not real) supplier bill images for demos and the
// evals suite, each with a ground-truth JSON of its true line items. Run
// with: node backend/samples/generate.js
const { createCanvas } = require("@napi-rs/canvas");
const fs = require("fs");
const path = require("path");

const money = (n) => `$${n.toFixed(2)}`;

const renderBill = (bill) => {
  const rowHeight = 32;
  const headerHeight = 170;
  const footerHeight = 110;
  const width = 700;
  const height = headerHeight + bill.lines.length * rowHeight + footerHeight;

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#111111";

  ctx.font = "bold 26px sans-serif";
  ctx.fillText(bill.supplier, 30, 45);
  ctx.font = "14px sans-serif";
  ctx.fillText(`Invoice #${bill.invoice_number}`, 30, 68);
  ctx.fillText(`Date: ${bill.date}`, 30, 86);
  ctx.fillText("INVOICE", width - 130, 45);

  ctx.strokeStyle = "#999999";
  ctx.beginPath(); ctx.moveTo(30, 105); ctx.lineTo(width - 30, 105); ctx.stroke();

  ctx.font = "bold 13px sans-serif";
  const cols = { desc: 30, qty: 420, price: 490, total: 590 };
  ctx.fillText("Description", cols.desc, 128);
  ctx.fillText("Qty", cols.qty, 128);
  ctx.fillText("Unit Price", cols.price, 128);
  ctx.fillText("Line Total", cols.total, 128);
  ctx.beginPath(); ctx.moveTo(30, 138); ctx.lineTo(width - 30, 138); ctx.stroke();

  ctx.font = "14px sans-serif";
  let y = 160;
  for (const line of bill.lines) {
    ctx.fillText(line.description, cols.desc, y);
    ctx.fillText(String(line.qty), cols.qty, y);
    ctx.fillText(money(line.unit_price), cols.price, y);
    ctx.fillText(money(line.line_total), cols.total, y);
    y += rowHeight;
  }

  y += 10;
  ctx.beginPath(); ctx.moveTo(380, y); ctx.lineTo(width - 30, y); ctx.stroke();
  y += 24;
  ctx.fillText("Subtotal", 420, y); ctx.fillText(money(bill.subtotal), cols.total, y);
  y += 22;
  ctx.fillText("Tax", 420, y); ctx.fillText(money(bill.tax), cols.total, y);
  y += 22;
  ctx.font = "bold 15px sans-serif";
  ctx.fillText("Total", 420, y); ctx.fillText(money(bill.total), cols.total, y);

  return canvas.toBuffer("image/png");
};

const BILLS = [
  {
    file: "01-acme-clean",
    supplier: "Acme Wholesale", invoice_number: "INV-1001", date: "2026-11-02",
    lines: [
      { description: "Dark Roast Blend", sku: "BEV-COF-001", qty: 50, unit_price: 9.50, line_total: 475.00 },
      { description: "Green Tea Box",     sku: "BEV-TEA-001", qty: 30, unit_price: 7.00, line_total: 210.00 },
      { description: "Mixed Nuts 200g",   sku: "SNK-NUT-001", qty: 20, unit_price: 11.00, line_total: 220.00 },
    ],
    subtotal: 905.00, tax: 45.25, total: 950.25,
    notes: "Clean bill — every line matches the seed catalog by SKU, no overcharge.",
  },
  {
    file: "02-acme-overcharge",
    supplier: "Acme Wholesale", invoice_number: "INV-1002", date: "2026-11-09",
    lines: [
      { description: "Dark Roast Blend",  sku: "BEV-COF-001", qty: 40, unit_price: 11.00, line_total: 440.00 },
      { description: "Sea Salt Crisps",   sku: "SNK-CHP-001", qty: 25, unit_price: 5.50,  line_total: 137.50 },
    ],
    subtotal: 577.50, tax: 28.87, total: 606.37,
    notes: "Dark Roast Blend billed at $11.00 vs an agreed price of $9.50 — a 15.8% overcharge, (11-9.50)*40 = $60.00.",
    expectedOvercharge: 60.00,
  },
  {
    file: "03-northside-new-product",
    supplier: "Northside Produce", invoice_number: "INV-77", date: "2026-10-14",
    lines: [
      { description: "Organic Bananas (case)", qty: 10, unit_price: 15.00, line_total: 150.00 },
      { description: "Orange Pressed Juice",   qty: 20, unit_price: 3.50,  line_total: 70.00 },
    ],
    subtotal: 220.00, tax: 0, total: 220.00,
    notes: "Organic Bananas isn't in the seed catalog — should be flagged 'new product', never force-matched.",
  },
  {
    file: "04-acme-bigorder",
    supplier: "Acme Wholesale", invoice_number: "INV-2050", date: "2026-11-20",
    lines: [
      { description: "Dark Roast Blend",  sku: "BEV-COF-001", qty: 100, unit_price: 9.50,  line_total: 950.00 },
      { description: "Light Roast Blend", sku: "BEV-COF-002", qty: 80,  unit_price: 8.00,  line_total: 640.00 },
      { description: "Green Tea Box",     sku: "BEV-TEA-001", qty: 60,  unit_price: 7.00,  line_total: 420.00 },
      { description: "Mixed Nuts 200g",   sku: "SNK-NUT-001", qty: 40,  unit_price: 11.00, line_total: 440.00 },
      { description: "Sea Salt Crisps",   sku: "SNK-CHP-001", qty: 50,  unit_price: 5.50,  line_total: 275.00 },
    ],
    subtotal: 2725.00, tax: 136.25, total: 2861.25,
    notes: "Larger multi-line restock order, all at agreed prices — no overcharge.",
  },
  {
    file: "05-smallshop-basic",
    supplier: "Smallshop Distributors", invoice_number: "SS-004", date: "2026-11-25",
    lines: [
      { description: "Orange Pressed Juice", qty: 15, unit_price: 3.75, line_total: 56.25 },
    ],
    subtotal: 56.25, tax: 0, total: 56.25,
    notes: "Single-line, no-tax bill — the simplest case.",
  },
];

const outDir = __dirname;
for (const bill of BILLS) {
  const png = renderBill(bill);
  fs.writeFileSync(path.join(outDir, `${bill.file}.png`), png);
  fs.writeFileSync(path.join(outDir, `${bill.file}.json`), JSON.stringify(bill, null, 2));
  console.log(`wrote ${bill.file}.png + .json (${png.length} bytes)`);
}
