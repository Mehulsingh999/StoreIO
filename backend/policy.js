// backend/policy.js
// The single gate every tool call passes through before it runs. Read tools
// always run. adjust_stock runs immediately only for small deltas; larger
// ones, and every propose_order / propose_transfer, become a pending
// approval instead of touching stock. Every call is written to audit_log.
const { run } = require("./db/database");
const { READ_TOOL_NAMES } = require("./tools");
const { getLastKnownCost } = require("./tools/helpers");

const ADJUST_LIMIT        = 10;    // |delta| above this requires manager approval
const ORDER_REVIEW_TOTAL  = 500;   // order total above this needs review
const ORDER_REVIEW_MARKUP = 0.10;  // line priced more than 10% over last known cost needs review

const logAudit = ({ tool, args, decision, reason, user }) =>
  run(
    "INSERT INTO audit_log (tool,args,decision,reason,user) VALUES (?,?,?,?,?)",
    [tool, JSON.stringify(args), decision, reason, user]
  );

const createApproval = async ({ type, payload, reason, user }) => {
  const r = await run(
    "INSERT INTO approvals (type,payload,reason,status,created_by) VALUES (?,?,?,?,?)",
    [type, JSON.stringify(payload), reason, "pending", user]
  );
  return r.lastInsertRowid;
};

// Flags an order for manager review: total over $500, or any line priced
// more than 10% above that SKU's last known cost.
const evaluateOrder = async (input) => {
  let total = 0;
  const flags = [];
  for (const line of input.lines) {
    total += line.qty * line.unit_price;
    const { cost, source } = await getLastKnownCost(line.sku, input.store_id);
    if (cost != null && line.unit_price > cost * (1 + ORDER_REVIEW_MARKUP)) {
      flags.push(`${line.sku}: unit_price $${line.unit_price} is more than 10% above last known cost $${cost} (${source})`);
    }
  }
  if (total > ORDER_REVIEW_TOTAL) flags.push(`order total $${total.toFixed(2)} exceeds $${ORDER_REVIEW_TOTAL}`);
  return { total: Number(total.toFixed(2)), needsReview: flags.length > 0, flags };
};

// toolName: the tool being called. input: already validated by tool.validate.
// tool: the tool definition object (so gate can call its run/apply). user: username string.
const gate = async (toolName, input, tool, user) => {
  if (READ_TOOL_NAMES.has(toolName)) {
    const result = await tool.run(input);
    await logAudit({ tool: toolName, args: input, decision: "allowed", reason: "read-only", user });
    return { decision: "allowed", result };
  }

  if (toolName === "adjust_stock") {
    if (Math.abs(input.delta) <= ADJUST_LIMIT) {
      const result = await tool.apply(input, { user });
      await logAudit({ tool: toolName, args: input, decision: "allowed", reason: `|delta| <= ${ADJUST_LIMIT}`, user });
      return { decision: "allowed", result };
    }
    const sign = input.delta > 0 ? "+" : "";
    const reason = `Change of ${sign}${input.delta} units is over the ${ADJUST_LIMIT}-unit limit for automatic changes.`;
    const approvalId = await createApproval({ type: "adjustment", payload: input, reason, user });
    await logAudit({ tool: toolName, args: input, decision: "held", reason, user });
    return { decision: "held", approvalId, reason };
  }

  if (toolName === "propose_order") {
    const { total, needsReview, flags } = await evaluateOrder(input);
    const payload = { ...input, total, needsReview, flags };
    const reason = needsReview ? `needs review: ${flags.join("; ")}` : "standard order — manager approval required to apply";
    const approvalId = await createApproval({ type: "order", payload, reason, user });
    await logAudit({ tool: toolName, args: input, decision: "held", reason, user });
    return { decision: "held", approvalId, needsReview, total, flags };
  }

  if (toolName === "propose_transfer") {
    const reason = "transfers always require manager approval before stock moves";
    const approvalId = await createApproval({ type: "transfer", payload: input, reason, user });
    await logAudit({ tool: toolName, args: input, decision: "held", reason, user });
    return { decision: "held", approvalId, reason };
  }

  throw new Error(`Unknown tool "${toolName}" passed to policy gate`);
};

// Modules outside tools/ (bills, agents) register their own approval types
// here instead of policy.js importing them — avoids a require cycle, since
// those modules need createApproval from this file.
const EXTRA_APPROVAL_HANDLERS = {};
const registerApprovalType = (type, applyFn) => { EXTRA_APPROVAL_HANDLERS[type] = applyFn; };

// Applies a pending approval's underlying action. Called by the approvals
// route inside a db.batch() transaction after a manager approves it.
const applyApproval = async (approval, toolMap, user) => {
  const payload = JSON.parse(approval.payload);
  if (approval.type === "adjustment") return toolMap.adjust_stock.apply(payload, { user });
  if (approval.type === "order")      return toolMap.propose_order.apply(payload, { user });
  if (approval.type === "transfer")   return toolMap.propose_transfer.apply(payload, { user });
  if (EXTRA_APPROVAL_HANDLERS[approval.type]) return EXTRA_APPROVAL_HANDLERS[approval.type](payload, { user });
  throw new Error(`Unknown approval type "${approval.type}"`);
};

module.exports = {
  gate, applyApproval, evaluateOrder, createApproval, registerApprovalType,
  ADJUST_LIMIT, ORDER_REVIEW_TOTAL, ORDER_REVIEW_MARKUP,
};
