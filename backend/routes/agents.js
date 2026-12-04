// backend/routes/agents.js
const router = require("express").Router();
const { auth } = require("../middleware/auth");
const { runRestockAgent } = require("../agents/restock");
const { runAnomalyWatcher } = require("../agents/anomaly");

// POST /api/agents/restock/run
router.post("/restock/run", auth, async (_, res) => {
  try {
    const result = await runRestockAgent({ apiKey: process.env.ANTHROPIC_API_KEY });
    res.json(result);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/agents/anomaly/run
router.post("/anomaly/run", auth, async (_, res) => {
  try {
    const result = await runAnomalyWatcher({ apiKey: process.env.ANTHROPIC_API_KEY });
    res.json(result);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
