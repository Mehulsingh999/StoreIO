// backend/routes/chat.js
const router = require("express").Router();
const { all, run } = require("../db/database");
const { auth } = require("../middleware/auth");
const { TOOL_MAP, ANTHROPIC_TOOL_DEFS } = require("../tools");
const policy = require("../policy");
const { calcCost } = require("../pricing");

const MAX_ROUNDS = 6;
const CHAT_MODEL = process.env.CHAT_MODEL || "claude-haiku-4-5";

// Static across every request — no date, no username, nothing per-request —
// so the whole block is eligible for Anthropic's prompt cache. A per-request
// "store directory" (names + counts, not full inventory) is included: it
// only changes when the catalog changes, not on every message.
const SYSTEM = async () => {
  const stores = await all(`
    SELECT o.name,
      (SELECT COUNT(*) FROM categories c WHERE c.outlet_id = o.id) AS categories,
      (SELECT COUNT(*) FROM products p   WHERE p.outlet_id = o.id) AS products
    FROM outlets o ORDER BY o.name
  `);
  const directory = stores.length
    ? stores.map(s => `  ${s.name} — ${s.categories} categories, ${s.products} products`).join("\n")
    : "  (no stores exist yet)";

  return `You are StoreIO, an inventory management assistant for a multi-outlet retail business.

Store directory:
${directory}

This is only a directory — not inventory data. You have tools to look up real stock, sales and prices, and to propose or make changes. Never guess a quantity, price, SKU or store name — call a tool to check. If a tool call fails with an "Unknown store" or "Unknown SKU" error, it lists the valid values; use those, or ask the user to clarify.

Some tool calls don't take effect immediately:
- adjust_stock applies right away only for changes of 10 units or fewer; larger ones are queued for manager approval.
- propose_order and propose_transfer NEVER change stock themselves — every call to them queues a manager approval.
When a tool result's decision is "held", tell the user plainly that the action is pending manager approval and has not taken effect yet — don't describe it as done.

Chain multiple tool calls in one turn when it makes sense (e.g. look up stock, then propose an order). Confirm what happened (or what's pending) in plain English after your tool calls. Use **bold** for product names, SKUs and quantities.`;
};

// Cache markers: the whole system block, and everything up to (and
// including) the last tool definition. Nothing per-request goes before
// either marker — today's date goes in the message turn instead (see
// injectDate below), never in system or tools.
const cachedSystem = (text) => [{ type: "text", text, cache_control: { type: "ephemeral" } }];
const cachedTools = () =>
  ANTHROPIC_TOOL_DEFS.map((t, i) =>
    i === ANTHROPIC_TOOL_DEFS.length - 1 ? { ...t, cache_control: { type: "ephemeral" } } : t
  );

// Stamps today's date onto the newest user turn only — after the cached
// prefix, so it never busts the cache the way putting it in `system` would.
const injectDate = (convo) => {
  const last = convo[convo.length - 1];
  if (!last || last.role !== "user") return convo;
  const today = new Date().toISOString().slice(0, 10);
  const stamp = `[Today's date: ${today}]\n\n`;
  const stamped = typeof last.content === "string"
    ? stamp + last.content
    : [{ type: "text", text: stamp.trim() }, ...(Array.isArray(last.content) ? last.content : [last.content])];
  return [...convo.slice(0, -1), { ...last, content: stamped }];
};

const logUsage = (model, usage, route, user) =>
  run(
    `INSERT INTO usage (model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd,route,user)
     VALUES (?,?,?,?,?,?,?,?)`,
    [
      model,
      usage?.input_tokens ?? 0,
      usage?.output_tokens ?? 0,
      usage?.cache_read_input_tokens ?? 0,
      usage?.cache_creation_input_tokens ?? 0,
      calcCost(model, usage),
      route,
      user || null,
    ]
  );

const ANTHROPIC_TIMEOUT_MS = 45000; // shorter than any platform gateway timeout, so we return a clean error first

const callAnthropic = async (apiKey, { model, system, messages, tools, maxTokens = 2000 }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANTHROPIC_TIMEOUT_MS);
  let response;
  try {
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages, ...(tools ? { tools } : {}) }),
      signal: controller.signal,
    });
  } catch (e) {
    if (e.name === "AbortError") throw new Error(`Anthropic request timed out after ${ANTHROPIC_TIMEOUT_MS / 1000}s`);
    throw new Error(`Anthropic request failed: ${e.message}`); // DNS failure, connection refused, etc.
  } finally {
    clearTimeout(timer);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Anthropic returned a non-JSON response (HTTP ${response.status}) — likely an upstream gateway error`);
  }

  if (response.status === 401) throw new Error("Anthropic error: invalid or revoked API key (401) — check ANTHROPIC_API_KEY");
  if (response.status === 404) throw new Error(`Anthropic error: model "${model}" not found (404) — check the model name`);
  if (response.status === 400 && /credit|billing|quota/i.test(data.error?.message || "")) {
    throw new Error(`Anthropic error: billing/credit issue — ${data.error.message}`);
  }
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

  const user = req.user.username;

  try {
    const systemText = await SYSTEM();
    const system = cachedSystem(systemText);
    const tools = cachedTools();
    let convo = injectDate(messages.map(m => ({ role: m.role, content: m.content })));
    const toolCalls = [];
    let finalText = null;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const data = await callAnthropic(anthropicKey, { model: CHAT_MODEL, system, messages: convo, tools });
      await logUsage(CHAT_MODEL, data.usage, "chat", user);
      const content = data.content || [];
      const toolUses = content.filter(b => b.type === "tool_use");

      if (!toolUses.length) {
        finalText = content.filter(b => b.type === "text").map(b => b.text).join("");
        break;
      }

      convo.push({ role: "assistant", content });

      const runs = await Promise.all(toolUses.map(tu => runTool(tu, user)));
      const toolResultBlocks = runs.map(({ toolUse, outcome, isError }) => {
        toolCalls.push({ tool: toolUse.name, input: toolUse.input, ...outcome });
        return { type: "tool_result", tool_use_id: toolUse.id, content: JSON.stringify(outcome), is_error: isError };
      });
      convo.push({ role: "user", content: toolResultBlocks });
    }

    if (finalText === null) {
      // Hit MAX_ROUNDS still holding tool calls — one last call without tools to force a wrap-up reply.
      const data = await callAnthropic(anthropicKey, { model: CHAT_MODEL, system, messages: convo });
      await logUsage(CHAT_MODEL, data.usage, "chat", user);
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
      model: CHAT_MODEL,
    });
  } catch (e) {
    console.error("Chat error:", e);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
