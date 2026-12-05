// backend/bills/pipeline.js
// Orchestrates one uploaded bill through read -> checks -> escalation ->
// product matching -> price audit -> approvals. Requires "./approvalHandlers"
// to have been loaded first (it registers with policy.js) — routes/bills.js
// requires that before this module is used.
const { run, get, all, batch } = require("../db/database");
const { callAnthropicVision } = require("./visionRead");
const { checkMath } = require("./mathCheck");
const { extractWords } = require("./runOcr");
const { checkOcrRows } = require("./ocrRowCheck");
const { matchLine } = require("./matchProducts");
const { auditLine } = require("./priceAudit");
const { calcCost } = require("../pricing");
require("./approvalHandlers");
const policy = require("../policy");

const CHAT_MODEL = process.env.CHAT_MODEL || "claude-haiku-4-5";
const STRONG_MODEL = process.env.STRONG_MODEL || "claude-sonnet-4-6";

const logUsage = (model, usage, route, user) =>
  run(
    `INSERT INTO usage (model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd,route,user)
     VALUES (?,?,?,?,?,?,?,?)`,
    [model, usage?.input_tokens ?? 0, usage?.output_tokens ?? 0, usage?.cache_read_input_tokens ?? 0,
     usage?.cache_creation_input_tokens ?? 0, calcCost(model, usage), route, user || null]
  );

const findOrCreateSupplier = async (name) => {
  const clean = (name || "Unknown supplier").trim();
  const existing = await get("SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE", [clean]);
  if (existing) return existing.id;
  const r = await run("INSERT INTO suppliers (name) VALUES (?)", [clean]);
  return r.lastInsertRowid;
};

// Runs OCR; never throws — callers get a "not verified" result instead.
const safeOcrCheck = async (imageBuffer, lines) => {
  try {
    const words = await extractWords(imageBuffer);
    return checkOcrRows(words, lines);
  } catch (e) {
    return { pass: null, notVerified: true, reason: e.message, results: [] };
  }
};

// Looks up the most recent agreed price for supplier+sku, on or before today.
const agreedPriceFor = async (supplierId, sku) => {
  const row = await get(
    `SELECT agreed_price FROM supplier_prices
     WHERE supplier_id = ? AND sku = ? COLLATE NOCASE AND effective_date <= date('now')
     ORDER BY effective_date DESC LIMIT 1`,
    [supplierId, sku]
  );
  return row?.agreed_price ?? null;
};

// imageBuffer is always an already-rasterized image (PDF page 1 rendered by
// the caller) — this module only deals with images.
const processBill = async ({ imageBuffer, mediaType, imagePath, storeId, apiKey, user }) => {
  // a. Read
  let { bill, usage } = await callAnthropicVision(apiKey, { model: CHAT_MODEL, imageBuffer, mediaType });
  await logUsage(CHAT_MODEL, usage, "bill_read", user);
  let modelUsed = CHAT_MODEL;

  // b + c. Math + OCR checks
  let mathResult = checkMath(bill);
  let ocrResult = await safeOcrCheck(imageBuffer, bill.lines);
  let escalated = false;

  const hardFailure = (math, ocr) => math.pass === false || ocr.pass === false;

  // d. Escalate once with the stronger model if either check hard-fails.
  let status;
  if (hardFailure(mathResult, ocrResult)) {
    escalated = true;
    const retry = await callAnthropicVision(apiKey, { model: STRONG_MODEL, imageBuffer, mediaType });
    await logUsage(STRONG_MODEL, retry.usage, "bill_read_escalated", user);
    bill = retry.bill;
    modelUsed = STRONG_MODEL;
    mathResult = checkMath(bill);
    ocrResult = await safeOcrCheck(imageBuffer, bill.lines);
    status = hardFailure(mathResult, ocrResult) ? "needs_human" : "escalated";
  } else {
    status = "verified";
  }

  // e. Match lines to products at this store
  const supplierId = await findOrCreateSupplier(bill.supplier);
  const matchedLines = [];
  for (const line of bill.lines) {
    const match = await matchLine(line, storeId);
    matchedLines.push({ ...line, ...match });
  }

  // f. Audit against agreed prices
  let totalOvercharge = 0;
  const overchargeLines = [];
  for (const line of matchedLines) {
    if (!line.sku && !line.product_id) { line.overcharge_amount = 0; continue; }
    const sku = line.sku || (await get("SELECT sku FROM products WHERE id=?", [line.product_id]))?.sku;
    const agreed = sku ? await agreedPriceFor(supplierId, sku) : null;
    const audit = sku ? auditLine({ unit_price: line.unit_price, qty: line.qty, agreed_price: agreed }) : null;
    line.overcharge_amount = audit?.overcharge ? audit.amount : 0;
    if (audit?.overcharge) { totalOvercharge += audit.amount; overchargeLines.push(line); }
  }

  const checks = {
    math: mathResult,
    ocr: ocrResult,
    escalated,
    modelUsed,
  };

  // Persist bill + lines, then create approvals, all in one transaction.
  const result = await batch(async () => {
    const billRes = await run(
      `INSERT INTO bills (supplier_id,supplier_name_raw,invoice_number,bill_date,store_id,image_path,status,subtotal,tax,total,model_used,checks,created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [supplierId, bill.supplier, bill.invoice_number || null, bill.date || null, storeId, imagePath,
       status, bill.subtotal, bill.tax, bill.total, modelUsed, JSON.stringify(checks), user]
    );
    const billId = billRes.lastInsertRowid;

    for (const line of matchedLines) {
      await run(
        `INSERT INTO bill_lines (bill_id,description,qty,unit_price,line_total,printed_row,sku,product_id,match_confidence,overcharge_amount)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [billId, line.description, line.qty, line.unit_price, line.line_total, line.printed_row || null,
         line.sku || null, line.product_id, line.match_confidence, line.overcharge_amount]
      );
    }

    const receivePayload = {
      bill_id: billId, store_id: storeId, supplier_id: supplierId, supplier_name: bill.supplier,
      invoice_number: bill.invoice_number, total: bill.total,
      lines: matchedLines.map(l => ({ product_id: l.product_id, qty: l.qty, description: l.description })),
    };
    const receiveApprovalId = await policy.createApproval({
      type: "receive_bill", payload: receivePayload,
      reason: `Bill #${billId} from ${bill.supplier} ready to receive`, user,
    });

    let creditApprovalId = null;
    if (overchargeLines.length) {
      creditApprovalId = await policy.createApproval({
        type: "credit_request",
        payload: {
          bill_id: billId, store_id: storeId, supplier_id: supplierId, supplier_name: bill.supplier,
          invoice_number: bill.invoice_number, total_overcharge: Number(totalOvercharge.toFixed(2)),
          lines: overchargeLines.map(l => ({ description: l.description, sku: l.sku, qty: l.qty, unit_price: l.unit_price, overcharge_amount: l.overcharge_amount })),
        },
        reason: `$${totalOvercharge.toFixed(2)} in overcharges detected on bill #${billId}`, user,
      });
    }

    return { billId, receiveApprovalId, creditApprovalId };
  });

  return { ...result, status, checks, totalOvercharge: Number(totalOvercharge.toFixed(2)) };
};

module.exports = { processBill };
