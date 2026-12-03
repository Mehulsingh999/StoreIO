// backend/routes/chat.js
const router = require("express").Router();
const { all } = require("../db/database");
const { auth } = require("../middleware/auth");
const { TOOL_MAP, ANTHROPIC_TOOL_DEFS } = require("../tools");
const policy = require("../policy");

const MAX_ROUNDS = 6;

const SYSTEM = async () => {
  const outlets = await all("SELECT name FROM outlets ORDER BY name");
  const storeList = outlets.length ? outlets.map(o => o.name).join(", ") : "(no stores exist yet)";

  return `You are StoreIO, an inventory management assistant for a multi-outlet retail business.

Stores: ${storeList}

You have tools to look up real data and to propose or make changes. Never guess a quantity, price, SKU or store name — call a tool to check. If a tool call fails with an "Unknown store" or "Unknown SKU" error, it lists the valid values; use those, or ask the user to clarify.

Some tool calls don't take effect immediately:
- adjust_stock applies right away only for changes of 10 units or fewer; larger ones are queued for manager approval.
- propose_order and propose_transfer NEVER change stock themselves — every call to them queues a manager approval.
When a tool result's decision is "held", tell the user plainly that the action is pending manager approval and has not taken effect yet — don't describe it as done.

Chain multiple tool calls in one turn when it makes sense (e.g. look up stock, then propose an order). Confirm what happened (or what's pending) in plain English after your tool calls. Use **bold** for product names, SKUs and quantities.`;
};

const callAnthropic = async (apiKey, { system, messages }) => {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 2000,
      system,
      messages,
      tools: ANTHROPIC_TOOL_DEFS,
    }),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(`Anthropic error: ${data.error?.message || JSON.stringify(data)}`);
  return data;
};

// Runs one tool_use block through validation + the policy gate.
// Never throws — failures become a tool_result with is_error: true.
const runTool = async (toolUse, user) => {
  const tool = TOOL_MAP[toolUse.name];
  try {
    if (!tool) throw new Error(`Unknown tool "${toolUse.name}"`);
    const validated = await tool.validate(toolUse.input || {});
    const outcome = await policy.gate(toolUse.name, validated, tool, user);
    return { toolUse, outcome, isError: false };
  } catch (e) {
    return { toolUse, outcome: { decision: "error", error: e.message }, isError: true };
  }
};

// POST /api/chat
router.post("/", auth, async (req, res) => {
  const { messages } = req.body;
  if (!Array.isArray(messages) || !messages.length)
    return res.status(400).json({ error: "messages array required" });

  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (!anthropicKey)
    return res.status(500).json({ error: "ANTHROPIC_API_KEY not set in environment" });

  try {
    const system = await SYSTEM();
    const convo = messages.map(m => ({ role: m.role, content: m.content }));
    const toolCalls = [];
    let finalText = null;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const data = await callAnthropic(anthropicKey, { system, messages: convo });
      const content = data.content || [];
      const toolUses = content.filter(b => b.type === "tool_use");

      if (!toolUses.length) {
        finalText = content.filter(b => b.type === "text").map(b => b.text).join("");
        break;
      }

      convo.push({ role: "assistant", content });

      const runs = await Promise.all(toolUses.map(tu => runTool(tu, req.user.username)));
      const toolResultBlocks = runs.map(({ toolUse, outcome, isError }) => {
        toolCalls.push({ tool: toolUse.name, input: toolUse.input, ...outcome });
        return { type: "tool_result", tool_use_id: toolUse.id, content: JSON.stringify(outcome), is_error: isError };
      });
      convo.push({ role: "user", content: toolResultBlocks });
    }

    if (finalText === null) {
      // Hit MAX_ROUNDS still holding tool calls — one last call without tools to force a wrap-up reply.
      const data = await callAnthropic(anthropicKey, { system, messages: convo });
      finalText = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
    }

    // Keep the old shape so the current UI's action banner keeps working.
    const actionResults = toolCalls
      .filter(c => c.tool === "adjust_stock" || c.tool === "propose_order" || c.tool === "propose_transfer")
      .map(c => {
        if (c.decision === "allowed") return { executed: true, type: c.tool, ...c.result };
        if (c.decision === "held")    return { executed: false, type: c.tool, error: `Pending manager approval (approval #${c.approvalId})` };
        return { executed: false, type: c.tool, error: c.error };
      });

    res.json({
      reply: (finalText || "").trim() || "(no response)",
      actionResults: actionResults.length ? actionResults : null,
      toolCalls,
      provider: "anthropic",
    });
  } catch (e) {
    console.error("Chat error:", e);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
