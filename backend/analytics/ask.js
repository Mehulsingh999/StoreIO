// backend/analytics/ask.js
// Ask your data: Claude writes read-only SQL against StoreIO's database and answers.
// The SQL runs on a throwaway copy of the database with query_only on (see
// database.queryReadOnly), after a guard that allows one SELECT/WITH statement only.

const ALLOWED = /^\s*(select|with)\b/i;
const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|attach|detach|pragma|replace|vacuum|reindex)\b/i;
const MAX_ROWS = 200;
const MAX_TURNS = 8;

function guardSql(sql) {
  const s = String(sql || "").trim().replace(/;\s*$/, "");
  if (!s) return { error: "empty query" };
  if (s.includes(";")) return { error: "one statement only" };
  if (!ALLOWED.test(s) || FORBIDDEN.test(s)) return { error: "only read-only SELECT queries are allowed" };
  return { sql: s };
}

const SCHEMA = `
outlets(id, name, address)
categories(id, name, parent_id, outlet_id)
products(id, name, category_id, outlet_id, price, sku)      -- a product belongs to one outlet
inventory(id, product_id, outlet_id, quantity, low_stock_threshold, updated_at)  -- stock on hand now
sales(id, product_id, outlet_id, qty, unit_price, sale_date, source, is_demo)    -- one row per sale/day
suppliers(id, name, email), bills(id, supplier_id, invoice_number, bill_date, store_id, total, status)`;

const SYSTEM = `You are StoreIO's data analyst. Answer the owner's question by querying StoreIO's SQLite
database with run_sql, then call final_answer with the ONE query that produces the answer and a
one- or two-sentence answer.

Tables:${SCHEMA}

Rules:
- Join names: sales.outlet_id -> outlets.id, sales.product_id -> products.id.
- "Last N days" = sale_date > date((SELECT MAX(sale_date) FROM sales), '-N days'): exactly N days
  ending on the latest sale date, never >=. Dates are relative to the data, not today.
- "Sales" = SUM(qty) (units). Revenue = SUM(qty * unit_price) only when unit_price > 0; if prices
  are 0 or missing, answer in units and say so. Never refuse because prices are missing.
- final_answer's sql must be one statement returning exactly the rows that answer the question
  (LIMIT 1 for "which X had the most"; two numbers -> two columns of one row).
- Explore with at most 3 run_sql calls, then answer. Describe what the data shows, not why.
- You can only read. If asked to change or delete data, refuse in final_answer with sql "".`;

const TOOLS = [
  { name: "run_sql", description: "Run one read-only SELECT on StoreIO's database. Returns up to 200 rows.",
    input_schema: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] } },
  { name: "final_answer", description: "Give the final SQL and the answer.",
    input_schema: { type: "object", properties: { sql: { type: "string" }, answer: { type: "string" } }, required: ["sql", "answer"] } },
];

// queryFn(sql) -> { columns, rows } (throws on SQL error); callClaude({system, messages, tools, tool_choice}) -> response
async function askData(question, { queryFn, callClaude }) {
  const run = (sql) => {
    const g = guardSql(sql);
    if (g.error) return { error: g.error };
    try {
      const r = queryFn(g.sql);
      return { columns: r.columns, rows: r.rows.slice(0, MAX_ROWS), truncated: r.rows.length > MAX_ROWS };
    } catch (e) { return { error: e.message }; }
  };
  const messages = [{ role: "user", content: question }];
  const trail = [];
  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    const last = turn === MAX_TURNS;
    const resp = await callClaude({ system: SYSTEM, messages, tools: TOOLS,
      ...(last ? { tool_choice: { type: "tool", name: "final_answer" } } : {}) });
    messages.push({ role: "assistant", content: resp.content });
    const uses = resp.content.filter((b) => b.type === "tool_use");
    if (!uses.length) {
      return { answer: resp.content.filter((b) => b.type === "text").map((b) => b.text).join(" "), sql: null, result: null, queries: trail };
    }
    const results = [];
    for (const u of uses) {
      if (u.name === "final_answer") {
        const result = u.input.sql ? run(u.input.sql) : null;
        return { answer: u.input.answer, sql: u.input.sql || null, result, queries: trail };
      }
      const out = run(u.input.sql);
      trail.push({ sql: u.input.sql, rows: out.rows ? out.rows.length : 0, error: out.error || null });
      results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) });
    }
    messages.push({ role: "user", content: results });
  }
  return { answer: "(no answer)", sql: null, result: null, queries: trail };
}

module.exports = { askData, guardSql, SYSTEM, TOOLS, MAX_TURNS };
