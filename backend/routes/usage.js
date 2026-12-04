// backend/routes/usage.js
const router = require("express").Router();
const { get } = require("../db/database");
const { auth } = require("../middleware/auth");

const summarize = async (sinceExpr) => {
  const row = await get(`
    SELECT
      COUNT(*)                          AS requests,
      COALESCE(SUM(cost_usd), 0)        AS cost,
      COALESCE(SUM(input_tokens), 0)    AS input_tokens,
      COALESCE(SUM(output_tokens), 0)   AS output_tokens,
      COALESCE(SUM(cache_read_tokens), 0)  AS cache_read_tokens,
      COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens
    FROM usage
    WHERE created_at >= ${sinceExpr}
  `);
  const cacheableTokens = row.input_tokens + row.cache_read_tokens + row.cache_write_tokens;
  return {
    requests: row.requests,
    cost_usd: Number(row.cost.toFixed(4)),
    input_tokens: row.input_tokens,
    output_tokens: row.output_tokens,
    cache_read_tokens: row.cache_read_tokens,
    cache_write_tokens: row.cache_write_tokens,
    cache_hit_rate: cacheableTokens > 0 ? Number((row.cache_read_tokens / cacheableTokens).toFixed(4)) : 0,
  };
};

// GET /api/usage/summary
router.get("/summary", auth, async (_, res) => {
  try {
    const [today, month] = await Promise.all([
      summarize("date('now','start of day')"),
      summarize("date('now','start of month')"),
    ]);
    res.json({ today, month });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
