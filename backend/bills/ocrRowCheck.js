// backend/bills/ocrRowCheck.js
// Cross-checks the vision model's extracted lines against raw OCR output:
// does each line's price actually sit on the same printed row as the first
// word of its description? Pure logic — the Tesseract call lives in
// runOcr.js so this stays testable with fake word lists.
const { diceCoefficient } = require("./fuzzyMatch");

const TOLERANCE = 0.02;
const ROW_MATCH_THRESHOLD = 0.3;

// words: [{ text, bbox: { x0, y0, x1, y1 } }]
const groupIntoRows = (words) => {
  if (!words.length) return [];
  const withCenter = words
    .map(w => ({ ...w, yc: (w.bbox.y0 + w.bbox.y1) / 2, h: w.bbox.y1 - w.bbox.y0 }))
    .sort((a, b) => a.yc - b.yc);
  const medianHeight = withCenter.map(w => w.h).sort((a, b) => a - b)[Math.floor(withCenter.length / 2)] || 10;
  const threshold = medianHeight * 0.6;

  const rows = [];
  let current = [];
  let currentY = null;
  for (const w of withCenter) {
    if (current.length && Math.abs(w.yc - currentY) > threshold) {
      rows.push(current);
      current = [];
    }
    current.push(w);
    currentY = current.reduce((s, x) => s + x.yc, 0) / current.length; // running average
  }
  if (current.length) rows.push(current);

  return rows.map(row => ({
    words: row.sort((a, b) => a.bbox.x0 - b.bbox.x0),
    text: row.sort((a, b) => a.bbox.x0 - b.bbox.x0).map(w => w.text).join(" "),
  }));
};

const numberStrings = (text) =>
  (text.match(/\d+[.,]\d{1,2}|\d+/g) || []).map(s => parseFloat(s.replace(",", ".")));

const rowHasPrice = (row, ...candidates) => {
  const numbers = numberStrings(row.text);
  return candidates.some(price =>
    numbers.some(n => Math.abs(n - price) <= TOLERANCE)
  );
};

// Finds the OCR row whose text most resembles this line's description —
// not just "contains the first word", since two lines can share one
// ("Widget A" / "Widget B" would both match row 1 on first-word-only).
// Each row can only be claimed once, so two similar lines don't collide.
const matchRow = (description, rows, claimed) => {
  let best = null;
  for (const row of rows) {
    if (claimed.has(row)) continue;
    const score = diceCoefficient(description, row.text);
    if (score >= ROW_MATCH_THRESHOLD && (!best || score > best.score)) best = { row, score };
  }
  return best?.row ?? null;
};

// lines: bill_lines-shaped objects with { description, unit_price, line_total }
const checkOcrRows = (words, lines) => {
  try {
    const rows = groupIntoRows(words);
    if (!rows.length) return { pass: null, notVerified: true, reason: "No OCR text detected", results: [] };

    const claimed = new Set();
    const results = lines.map((line, i) => {
      const row = matchRow(line.description, rows, claimed);
      if (!row) return { index: i, verified: false, matched: null, reason: "description not found in OCR text" };
      claimed.add(row);
      const ok = rowHasPrice(row, line.unit_price, line.line_total);
      return { index: i, verified: true, matched: ok, row: row.text };
    });

    const checked = results.filter(r => r.verified);
    const mismatches = checked.filter(r => !r.matched);

    return {
      pass: checked.length > 0 ? mismatches.length === 0 : null,
      notVerified: checked.length === 0,
      results,
      mismatches: mismatches.map(m => m.index),
    };
  } catch (e) {
    return { pass: null, notVerified: true, reason: e.message, results: [] };
  }
};

module.exports = { checkOcrRows, groupIntoRows };
