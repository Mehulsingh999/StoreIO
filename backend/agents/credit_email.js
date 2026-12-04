// backend/agents/credit_email.js
// Drafts a credit-request email for a credit_request approval. Never sends
// anything — the owner gets Copy / "Open in email app" buttons in the UI.
// Two drafts are generated and fact-checked in code; if both pass, a Haiku
// judge picks the better one in both display orders, and if its pick flips
// with the order, both drafts go to the owner instead of an auto-pick.
const { factCheckEmail, detectJudgeFlip } = require("./creditEmailLogic");

const CHAT_MODEL = process.env.CHAT_MODEL || "claude-haiku-4-5";
const DUE_DAYS = 14;

const dueDate = () => {
  const d = new Date(Date.now() + DUE_DAYS * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
};

const fallbackDraft = (facts) =>
  `Subject: Credit request — Invoice ${facts.invoiceNumber}\n\n` +
  `Hello,\n\nWe found an overcharge of $${facts.totalOvercharge.toFixed(2)} on invoice ${facts.invoiceNumber}. ` +
  `Please issue a credit for $${facts.totalOvercharge.toFixed(2)} by ${dueDate()}.\n\nThank you,\n${facts.storeName || "StoreIO"}`;

const callAnthropicText = async (apiKey, prompt, maxTokens = 300) => {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: CHAT_MODEL, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(`Anthropic error: ${data.error?.message || JSON.stringify(data)}`);
  return (data.content || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
};

const draftEmail = async (apiKey, facts, variant) => {
  if (!apiKey) return fallbackDraft(facts);
  const prompt = `Draft a short, firm-but-polite email to a supplier requesting a credit. Facts (use only these numbers, don't invent any):
- Supplier: ${facts.supplierName}
- Invoice number: ${facts.invoiceNumber}
- Overcharge amount to credit: $${facts.totalOvercharge.toFixed(2)}
- Ask for the credit by: ${dueDate()}
${variant === 2 ? "Write it a little more concise than you otherwise would." : ""}
Include the invoice number and the dollar amount in the email body. No rude or accusatory language.`;
  try {
    return await callAnthropicText(apiKey, prompt);
  } catch {
    return fallbackDraft(facts);
  }
};

const judge = async (apiKey, first, second) => {
  if (!apiKey) return "first";
  const prompt = `Two draft credit-request emails follow. Reply with exactly one word: "first" or "second" — whichever is clearer and more likely to get a prompt response.\n\n--- FIRST ---\n${first}\n\n--- SECOND ---\n${second}`;
  try {
    const text = (await callAnthropicText(apiKey, prompt, 10)).toLowerCase();
    return text.includes("second") ? "second" : "first";
  } catch {
    return "first";
  }
};

// approval payload shape: { bill_id, supplier_id, supplier_name, invoice_number, total_overcharge, lines }
const draftCreditEmail = async ({ apiKey, payload, storeName }) => {
  const facts = {
    supplierName: payload.supplier_name, invoiceNumber: payload.invoice_number,
    totalOvercharge: payload.total_overcharge, storeName,
  };

  const [draftA, draftB] = await Promise.all([draftEmail(apiKey, facts, 1), draftEmail(apiKey, facts, 2)]);
  const checkOpts = { expectedAmount: payload.total_overcharge, invoiceNumber: payload.invoice_number };
  const checkA = factCheckEmail(draftA, checkOpts);
  const checkB = factCheckEmail(draftB, checkOpts);

  const passing = [checkA.pass && "A", checkB.pass && "B"].filter(Boolean);
  if (passing.length === 0) return { drafts: { A: draftA, B: draftB }, checks: { A: checkA, B: checkB }, winner: null, flipped: false, reason: "neither draft passed the fact-check" };
  if (passing.length === 1) return { drafts: { A: draftA, B: draftB }, checks: { A: checkA, B: checkB }, winner: passing[0], flipped: false };

  const call1 = await judge(apiKey, draftA, draftB);
  const call2 = await judge(apiKey, draftB, draftA);
  const { flipped, winner } = detectJudgeFlip(call1, call2);

  return { drafts: { A: draftA, B: draftB }, checks: { A: checkA, B: checkB }, winner, flipped };
};

module.exports = { draftCreditEmail };
