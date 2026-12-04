// backend/bills/matchProducts.js
const { get, all } = require("../db/database");
const { bestMatch } = require("./fuzzyMatch");

// Exact SKU first, then fuzzy name match within the same store. Never force
// a match below the fuzzy threshold — those come back as product_id: null,
// which the UI shows as "new product", not a guess.
const matchLine = async (line, storeId) => {
  if (line.sku) {
    const exact = await get(
      "SELECT id FROM products WHERE sku = ? COLLATE NOCASE AND outlet_id = ?",
      [line.sku, storeId]
    );
    if (exact) return { product_id: exact.id, match_confidence: 1 };
  }
  const candidates = await all("SELECT id, name FROM products WHERE outlet_id = ?", [storeId]);
  const match = bestMatch(line.description, candidates);
  if (match) return { product_id: match.candidate.id, match_confidence: Number(match.score.toFixed(2)) };
  return { product_id: null, match_confidence: null };
};

module.exports = { matchLine };
