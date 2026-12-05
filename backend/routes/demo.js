// backend/routes/demo.js
const router = require("express").Router();
const { auth } = require("../middleware/auth");
const { loadDemoData, clearDemoData, demoStatus } = require("../demoData");

// GET /api/demo/status — whether any is_demo row currently exists, for the
// sidebar badge.
router.get("/status", auth, async (_, res) => {
  try { res.json(await demoStatus()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/demo/load — idempotent: safe to call again, adds nothing twice.
router.post("/load", auth, async (_, res) => {
  try { res.json(await loadDemoData()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/demo/clear — deletes every is_demo row. Never touches a
// non-demo row, however it got created.
router.post("/clear", auth, async (_, res) => {
  try { res.json(await clearDemoData()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
