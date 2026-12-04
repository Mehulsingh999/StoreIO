// backend/bills/fuzzyMatch.js
// Small dependency-free fuzzy string matcher for "this printed description is
// probably this catalog product" — token-overlap (Dice coefficient) rather
// than edit-distance, since bill descriptions and catalog names are usually
// word-order-shuffled abbreviations of each other ("Dark Roast 1lb" vs
// "Dark Roast Blend").
const tokenize = (s) =>
  (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

const diceCoefficient = (a, b) => {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (!ta.length || !tb.length) return 0;
  const setB = new Map();
  tb.forEach(t => setB.set(t, (setB.get(t) || 0) + 1));
  let overlap = 0;
  for (const t of ta) {
    const remaining = setB.get(t) || 0;
    if (remaining > 0) { overlap++; setB.set(t, remaining - 1); }
  }
  return (2 * overlap) / (ta.length + tb.length);
};

// candidates: [{ id, name, ... }]. Returns the best match and its score, or
// null if nothing clears the threshold (caller should treat that as "new product").
const bestMatch = (description, candidates, threshold = 0.5) => {
  let best = null;
  for (const c of candidates) {
    const score = diceCoefficient(description, c.name);
    if (score >= threshold && (!best || score > best.score)) best = { candidate: c, score };
  }
  return best;
};

module.exports = { diceCoefficient, bestMatch };
