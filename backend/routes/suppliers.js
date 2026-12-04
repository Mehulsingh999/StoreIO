// backend/routes/suppliers.js
const router = require("express").Router();
const { get, all, run } = require("../db/database");
const { auth } = require("../middleware/auth");

const overchargeTotalsBySupplier = async () => {
  const rows = await all("SELECT payload FROM approvals WHERE type = 'credit_request'");
  const totals = new Map();
  for (const r of rows) {
    try {
      const p = JSON.parse(r.payload);
      totals.set(p.supplier_id, (totals.get(p.supplier_id) || 0) + (p.total_overcharge || 0));
    } catch { /* ignore malformed payload */ }
  }
  return totals;
};

// GET /api/suppliers
router.get("/", auth, async (_, res) => {
  try {
    const suppliers = await all("SELECT * FROM suppliers ORDER BY name");
    const totals = await overchargeTotalsBySupplier();
    res.json(suppliers.map(s => ({ ...s, total_overcharge: Number((totals.get(s.id) || 0).toFixed(2)) })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/", auth, async (req, res) => {
  try {
    const { name, email, contact } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: "Name required" });
    const r = await run("INSERT INTO suppliers (name,email,contact) VALUES (?,?,?)", [name.trim(), email?.trim() || "", contact?.trim() || ""]);
    res.json(await get("SELECT * FROM suppliers WHERE id=?", [r.lastInsertRowid]));
  } catch (e) {
    res.status(400).json({ error: e.message.includes("UNIQUE") ? "Supplier already exists" : e.message });
  }
});

// GET /api/suppliers/:id — agreed prices (with history, for the price-creep chart) + overcharges caught
router.get("/:id", auth, async (req, res) => {
  try {
    const supplier = await get("SELECT * FROM suppliers WHERE id=?", [req.params.id]);
    if (!supplier) return res.status(404).json({ error: "Supplier not found" });

    const prices = await all("SELECT sku, agreed_price, effective_date FROM supplier_prices WHERE supplier_id=? ORDER BY sku, effective_date", [req.params.id]);
    const creditRequests = await all("SELECT id, payload, status, created_at FROM approvals WHERE type='credit_request'");
    const overcharges = creditRequests
      .map(r => { try { return { ...JSON.parse(r.payload), approvalId: r.id, status: r.status, created_at: r.created_at }; } catch { return null; } })
      .filter(p => p && p.supplier_id === Number(req.params.id));

    res.json({
      ...supplier,
      prices,
      overcharges,
      total_overcharge: Number(overcharges.reduce((s, o) => s + (o.total_overcharge || 0), 0).toFixed(2)),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/:id/prices", auth, async (req, res) => {
  try {
    const { sku, agreed_price, effective_date } = req.body;
    if (!sku || agreed_price == null) return res.status(400).json({ error: "sku and agreed_price required" });
    await run(
      "INSERT INTO supplier_prices (supplier_id,sku,agreed_price,effective_date) VALUES (?,?,?,COALESCE(?,date('now')))",
      [req.params.id, sku, agreed_price, effective_date || null]
    );
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
