// evals/run.js — npm run eval (from repo root) or node evals/run.js
// Scores the Store Manager Copilot against 20 known-answer questions and
// the bill pipeline against 5 sample invoices with ground truth. Shows an
// estimated cost and waits for a yes before making any real API calls.
const path = require("path");
const fs = require("fs");
const readline = require("readline");

process.env.DB_PATH = path.join(__dirname, "eval-data.db");
const BACKEND_DIR = path.join(__dirname, "..", "backend");
process.chdir(BACKEND_DIR);

// evals/ has its own __dirname, so plain require("some-npm-package") would
// walk up from here looking for node_modules — it never finds backend's,
// since that's a sibling directory, not an ancestor. Resolve explicitly.
const requireFromBackend = (pkg) => require(path.join(BACKEND_DIR, "node_modules", pkg));
requireFromBackend("dotenv").config({ path: path.join(BACKEND_DIR, ".env") });

const { calcCost } = require("../backend/pricing");
const CHAT_MODEL = process.env.CHAT_MODEL || "claude-haiku-4-5";

const questions = require("./questions.json");
const SAMPLES_DIR = path.join(__dirname, "..", "backend", "samples");
const SAMPLE_FILES = ["01-acme-clean", "02-acme-overcharge", "03-northside-new-product", "04-acme-bigorder", "05-smallshop-basic"];

// ── Cost estimate (shown before any real API call) ────────────────────────────
const estimateCost = () => {
  // Rough per-question estimate: lean system+tools mostly cached after the
  // first call, ~2 tool-use rounds, short replies. Labelled as an estimate —
  // no offline tokenizer, no real usage data yet to calibrate against.
  const perQuestion = calcCost(CHAT_MODEL, { input_tokens: 150, cache_read_input_tokens: 1600, output_tokens: 250 });
  const chatTotal = perQuestion * questions.length;

  // Rough per-bill estimate: one haiku vision call (image + short prompt +
  // forced tool call), assuming no escalation (can't know ahead of time).
  const perBill = calcCost(CHAT_MODEL, { input_tokens: 1800, output_tokens: 400 });
  const billTotal = perBill * SAMPLE_FILES.length;

  return { perQuestion, chatTotal, perBill, billTotal, total: chatTotal + billTotal };
};

const confirm = (prompt) => new Promise((resolve) => {
  if (process.argv.includes("--yes")) return resolve(true);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(prompt, (answer) => { rl.close(); resolve(/^y(es)?$/i.test(answer.trim())); });
});

// ── Scoring helpers ────────────────────────────────────────────────────────────
const extractNumbers = (text) =>
  (text.match(/-?\d+(?:,\d{3})*(?:\.\d+)?/g) || []).map(s => parseFloat(s.replace(/,/g, "")));

const containsExpected = (text, expected) =>
  extractNumbers(text).some(n => Math.abs(n - expected) <= 0.01);

const close = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

async function main() {
  const estimate = estimateCost();
  console.log("=== StoreIO eval — cost estimate ===");
  console.log(`  ${questions.length} copilot questions  × ~$${estimate.perQuestion.toFixed(5)} ≈ $${estimate.chatTotal.toFixed(4)}`);
  console.log(`  ${SAMPLE_FILES.length} sample bills      × ~$${estimate.perBill.toFixed(5)} ≈ $${estimate.billTotal.toFixed(4)}`);
  console.log(`  Estimated total: ~$${estimate.total.toFixed(4)} (model: ${CHAT_MODEL}; assumes no bill needs escalation to the strong model)`);
  console.log();

  const proceed = await confirm("Proceed and call the real Anthropic API? (y/N): ");
  if (!proceed) { console.log("Aborted — no API calls made."); process.exit(0); }

  if (!process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY.includes("...")) {
    console.log("\n⚠️  ANTHROPIC_API_KEY is not set to a real key — calls will fail. Set it in backend/.env and re-run.");
  }

  const { seed } = require("./seed");
  const { billgate } = await seed();

  const jwt = requireFromBackend("jsonwebtoken");
  const express = requireFromBackend("express");
  const request = requireFromBackend("supertest");
  // Built directly (not via tests/testServer.js's buildApp()) — that helper
  // registers its own 404 catch-all as its last middleware, so routes added
  // after calling it are never reached.
  const app = express();
  app.use(express.json());
  app.use("/api/chat", require("../backend/routes/chat"));
  app.use("/api/bills", require("../backend/routes/bills"));
  const token = jwt.sign({ id: 1, username: "eval", role: "admin", outlet_id: null }, process.env.JWT_SECRET || "storeio-secret", { expiresIn: "1h" });
  const auth = () => ({ Authorization: `Bearer ${token}` });

  // ── Copilot Q&A ──────────────────────────────────────────────────────────────
  console.log("\n=== Running copilot questions ===");
  let chatPass = 0;
  for (const { question, expected } of questions) {
    try {
      const res = await request(app).post("/api/chat").set(auth()).send({ messages: [{ role: "user", content: question }] });
      const ok = res.body.reply && containsExpected(res.body.reply, expected);
      if (ok) chatPass++;
      console.log(`  [${ok ? "PASS" : "FAIL"}] ${question} (expected ${expected})`);
      if (!ok) console.log(`         reply: ${(res.body.reply || res.body.error || "(no reply)").slice(0, 150)}`);
    } catch (e) {
      console.log(`  [ERROR] ${question}: ${e.message}`);
    }
  }

  // ── Bill pipeline ────────────────────────────────────────────────────────────
  console.log("\n=== Running sample bills ===");
  let fieldsTotal = 0, fieldsPass = 0, overchargeCorrect = 0;
  for (const file of SAMPLE_FILES) {
    const truth = JSON.parse(fs.readFileSync(path.join(SAMPLES_DIR, `${file}.json`)));
    const imgPath = path.join(SAMPLES_DIR, `${file}.png`);
    try {
      const res = await request(app).post("/api/bills").set(auth()).field("store_id", String(billgate)).attach("file", imgPath);
      if (res.body.error) { console.log(`  [ERROR] ${file}: ${res.body.error}`); continue; }

      const billRes = await request(app).get(`/api/bills/${res.body.billId}`).set(auth());
      const lines = billRes.body.lines || [];
      truth.lines.forEach((t, i) => {
        const l = lines[i];
        ["qty", "unit_price", "line_total"].forEach((field) => {
          fieldsTotal++;
          if (l && close(l[field], t[field])) fieldsPass++;
        });
      });

      const expectedOvercharge = truth.expectedOvercharge ?? null;
      const gotOvercharge = res.body.creditApprovalId ? res.body.totalOvercharge : null;
      const overchargeOk = expectedOvercharge == null ? gotOvercharge == null : close(gotOvercharge, expectedOvercharge, 0.5);
      if (overchargeOk) overchargeCorrect++;

      console.log(`  [${file}] status=${res.body.status} fields=${truth.lines.length * 3} overcharge=${overchargeOk ? "correct" : "WRONG"}`);
    } catch (e) {
      console.log(`  [ERROR] ${file}: ${e.message}`);
    }
  }

  // ── Usage / cost / cache / escalation ───────────────────────────────────────
  const { all } = require("../backend/db/database");
  const usageRows = await all("SELECT * FROM usage");
  const sum = (field, routes) => usageRows.filter(r => !routes || routes.includes(r.route)).reduce((s, r) => s + (r[field] || 0), 0);

  const chatCost = sum("cost_usd", ["chat"]);
  const billCost = sum("cost_usd", ["bill_read", "bill_read_escalated"]);
  const totalInput = sum("input_tokens"), totalCacheRead = sum("cache_read_tokens"), totalCacheWrite = sum("cache_write_tokens");
  const cacheableTokens = totalInput + totalCacheRead + totalCacheWrite;
  const cacheHitRate = cacheableTokens > 0 ? totalCacheRead / cacheableTokens : 0;

  const billsRows = await all("SELECT checks FROM bills");
  const escalated = billsRows.filter(b => { try { return JSON.parse(b.checks).escalated; } catch { return false; } }).length;
  const escalationRate = billsRows.length ? escalated / billsRows.length : 0;

  console.log("\n=== Results ===");
  console.log(`Copilot accuracy:        ${chatPass}/${questions.length} (${(100 * chatPass / questions.length).toFixed(0)}%)`);
  console.log(`Bill field accuracy:     ${fieldsPass}/${fieldsTotal} (${fieldsTotal ? (100 * fieldsPass / fieldsTotal).toFixed(0) : 0}%)`);
  console.log(`Overcharge detection:    ${overchargeCorrect}/${SAMPLE_FILES.length}`);
  console.log(`Avg cost / question:     $${questions.length ? (chatCost / questions.length).toFixed(5) : 0}`);
  console.log(`Avg cost / bill:         $${billsRows.length ? (billCost / billsRows.length).toFixed(5) : 0}`);
  console.log(`Cache hit rate:          ${(cacheHitRate * 100).toFixed(1)}%`);
  console.log(`Escalation rate (bills): ${(escalationRate * 100).toFixed(1)}%`);
  console.log(`Total spend this run:    $${(chatCost + billCost).toFixed(4)}`);

  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
