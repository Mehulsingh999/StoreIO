// backend/routes/insights.js
const router = require("express").Router();
const { all } = require("../db/database");
const { auth } = require("../middleware/auth");

// GET /api/insights?store_id=
router.get("/", auth, async (req, res) => {
  try {
    const { store_id } = req.query;
    const sql = store_id
      ? "SELECT * FROM insights WHERE store_id IS NULL OR store_id = ? ORDER BY created_at DESC LIMIT 50"
      : "SELECT * FROM insights ORDER BY created_at DESC LIMIT 50";
    res.json(await all(sql, store_id ? [store_id] : []));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
