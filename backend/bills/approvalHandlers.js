// backend/bills/approvalHandlers.js
// Registers how "receive_bill" and "credit_request" approvals get applied
// once a manager approves them, through policy.js's generic registry.
const { run, get } = require("../db/database");
const policy = require("../policy");

// receive_bill payload: { bill_id, store_id, lines: [{product_id, qty, description}] }
// Only lines matched to an existing product get stock added — an unmatched
// "new product" line can't be received into inventory that doesn't exist yet.
const applyReceiveBill = async (payload, { user }) => {
  let received = 0;
  for (const line of payload.lines) {
    if (!line.product_id) continue;
    const prev = await get("SELECT quantity FROM inventory WHERE product_id=? AND outlet_id=?", [line.product_id, payload.store_id]);
    const newQty = (prev?.quantity ?? 0) + line.qty;
    await run(
      `INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold) VALUES (?,?,?,5)
       ON CONFLICT(product_id,outlet_id) DO UPDATE SET quantity=excluded.quantity, updated_at=CURRENT_TIMESTAMP`,
      [line.product_id, payload.store_id, newQty]
    );
    await run(
      "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user) VALUES (?,?,?,?,?)",
      [line.product_id, payload.store_id, line.qty, `Bill #${payload.bill_id} received`, user]
    );
    received++;
  }
  await run("UPDATE bills SET status='received' WHERE id=?", [payload.bill_id]);
  return { bill_id: payload.bill_id, lines_received: received, lines_skipped: payload.lines.length - received };
};

// credit_request has no stock side effect — approving it just means the
// owner has signed off on sending the (manually-copied) credit email.
const applyCreditRequest = async (payload) => ({
  bill_id: payload.bill_id,
  acknowledged: true,
  total_overcharge: payload.total_overcharge,
});

policy.registerApprovalType("receive_bill", applyReceiveBill);
policy.registerApprovalType("credit_request", applyCreditRequest);

module.exports = { applyReceiveBill, applyCreditRequest };
