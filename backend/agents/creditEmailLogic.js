// backend/agents/creditEmailLogic.js
// Pure checks on a drafted credit-request email — no network. The owner
// never sees an auto-sent email (none is ever sent automatically at all),
// but a draft that fails this fact-check shouldn't be presented as "ready."
const BANNED_PHRASES = [
  "unacceptable", "ridiculous", "scam", "rip off", "rip-off",
  "incompetent", "pathetic", "disgraceful", "outrageous", "fraud",
];

const extractDollarAmounts = (text) =>
  (text.match(/\$\s?[\d,]+(?:\.\d{2})?/g) || [])
    .map(s => parseFloat(s.replace(/[^0-9.]/g, "")));

// A "by <date>" ask, near a credit/refund/reimburse word.
const DATE_ASK_RE = /\b(?:by|before)\s+(?:[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{2}-\d{2})\b/i;
const CREDIT_WORD_RE = /\b(credit|refund|reimburse|reimbursement)\b/i;

const factCheckEmail = (text, { expectedAmount, invoiceNumber } = {}) => {
  const lower = (text || "").toLowerCase();

  const amounts = extractDollarAmounts(text);
  const amountOk = expectedAmount == null || amounts.some(a => Math.abs(a - expectedAmount) <= 0.01);

  const invoiceOk = !invoiceNumber || lower.includes(String(invoiceNumber).toLowerCase());

  const hasDateAsk = DATE_ASK_RE.test(text || "") && CREDIT_WORD_RE.test(text || "");

  const bannedPhraseFound = BANNED_PHRASES.find(p => lower.includes(p)) || null;
  const noRudeWords = !bannedPhraseFound;

  return {
    amountOk, invoiceOk, hasDateAsk, noRudeWords, bannedPhraseFound,
    pass: amountOk && invoiceOk && hasDateAsk && noRudeWords,
  };
};

// call1: judge's pick when shown (draftA, draftB) in that order — "first" or "second".
// call2: judge's pick when shown (draftB, draftA) — order swapped.
// If the judge's actual preferred draft flips depending purely on display
// order, that's position bias, not a real preference — show both to the owner.
const detectJudgeFlip = (call1, call2) => {
  const winner1 = call1 === "first" ? "A" : "B";
  const winner2 = call2 === "first" ? "B" : "A";
  const flipped = winner1 !== winner2;
  return { flipped, winner: flipped ? null : winner1 };
};

module.exports = { factCheckEmail, detectJudgeFlip, BANNED_PHRASES };
