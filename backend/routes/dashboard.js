// backend/routes/dashboard.js
const router = require("express").Router();
const { get, all } = require("../db/database");
const { auth } = require("../middleware/auth");

// GET /api/dashboard/today — everything the Today page's headline + stat tiles need in one call.
router.get("/today", auth, async (_, res) => {
  try {
    const creditRows = await all("SELECT payload, created_at FROM approvals WHERE type='credit_request'");
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);

    let moneyCaughtMonth = 0;
    let overchargesFound = 0;
    for (const r of creditRows) {
      try {
        const p = JSON.parse(r.payload);
        overchargesFound++;
        if (new Date(r.created_at) >= monthStart) moneyCaughtMonth += p.total_overcharge || 0;
      } catch { /* ignore malformed payload */ }
    }

    const [billsChecked, approvalsWaiting, itemsLow] = await Promise.all([
      get("SELECT COUNT(*) AS c FROM bills"),
      get("SELECT COUNT(*) AS c FROM approvals WHERE status='pending'"),
      get("SELECT COUNT(*) AS c FROM inventory WHERE quantity <= low_stock_threshold"),
    ]);

    res.json({
      moneyCaughtMonth: Number(moneyCaughtMonth.toFixed(2)),
      billsChecked: billsChecked.c,
      overchargesFound,
      approvalsWaiting: approvalsWaiting.c,
      itemsLow: itemsLow.c,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
