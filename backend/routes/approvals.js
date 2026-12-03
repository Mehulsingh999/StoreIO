// backend/routes/approvals.js
const router = require("express").Router();
const { run, get, all, batch } = require("../db/database");
const { auth } = require("../middleware/auth");
const { TOOL_MAP } = require("../tools");
const { applyApproval } = require("../policy");

router.get("/", auth, async (req, res) => {
  try {
    const { status } = req.query;
    const sql = status ? "SELECT * FROM approvals WHERE status=? ORDER BY created_at DESC" : "SELECT * FROM approvals ORDER BY created_at DESC";
    const rows = await all(sql, status ? [status] : []);
    res.json(rows.map(r => ({ ...r, payload: JSON.parse(r.payload) })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/:id/approve", auth, async (req, res) => {
  try {
    const approval = await get("SELECT * FROM approvals WHERE id=?", [req.params.id]);
    if (!approval) return res.status(404).json({ error: "Approval not found" });
    if (approval.status !== "pending") return res.status(400).json({ error: `Approval is already ${approval.status}` });

    const applied = await batch(async () => {
      const result = await applyApproval(approval, TOOL_MAP, req.user.username);
      await run(
        "UPDATE approvals SET status='approved', decided_by=?, decided_at=CURRENT_TIMESTAMP WHERE id=?",
        [req.user.username, approval.id]
      );
      return result;
    });

    res.json({ success: true, applied });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/:id/reject", auth, async (req, res) => {
  try {
    const approval = await get("SELECT * FROM approvals WHERE id=?", [req.params.id]);
    if (!approval) return res.status(404).json({ error: "Approval not found" });
    if (approval.status !== "pending") return res.status(400).json({ error: `Approval is already ${approval.status}` });

    await run(
      "UPDATE approvals SET status='rejected', decided_by=?, decided_at=CURRENT_TIMESTAMP WHERE id=?",
      [req.user.username, approval.id]
    );
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
