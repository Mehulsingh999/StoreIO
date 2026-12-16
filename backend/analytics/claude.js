// backend/analytics/claude.js
// Minimal Anthropic Messages call for the analytics routes, with usage logged to the `usage`
// table the same way routes/chat.js does (so the Settings cost view includes analytics).
const { run } = require("../db/database");
const { calcCost } = require("../pricing");

const MODEL = process.env.ANALYTICS_MODEL || process.env.CHAT_MODEL || "claude-haiku-4-5";
const TIMEOUT_MS = 60_000;

const makeClaude = (route, user) => async ({ system, messages, tools, tool_choice, maxTokens = 1200 }) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set in backend/.env");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages,
        ...(tools ? { tools } : {}), ...(tool_choice ? { tool_choice } : {}) }),
    });
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "Anthropic request timed out" : `Anthropic request failed: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error("Anthropic error: invalid or revoked API key (401) — check ANTHROPIC_API_KEY");
  if (!response.ok || data.error) throw new Error(`Anthropic error: ${data.error?.message || response.status}`);
  try {
    await run(
      `INSERT INTO usage (model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd,route,user)
       VALUES (?,?,?,?,?,?,?,?)`,
      [MODEL, data.usage?.input_tokens ?? 0, data.usage?.output_tokens ?? 0,
        data.usage?.cache_read_input_tokens ?? 0, data.usage?.cache_creation_input_tokens ?? 0,
        calcCost(MODEL, data.usage), route, user ?? null]
    );
  } catch { /* usage logging must never break the feature */ }
  return data;
};

module.exports = { makeClaude, MODEL };
