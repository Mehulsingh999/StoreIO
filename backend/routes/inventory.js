// backend/routes/inventory.js
const router = require("express").Router();
const { run, get, all } = require("../db/database");
const { auth } = require("../middleware/auth");

const BASE = `
  SELECT i.*, p.name AS product_name, p.price, p.sku,
    c.name AS category_name, o.name AS outlet_name,
    (i.quantity <= i.low_stock_threshold) AS low_stock
  FROM inventory i
  JOIN products p ON p.id=i.product_id
  JOIN categories c ON c.id=p.category_id
  JOIN outlets o ON o.id=i.outlet_id
`;

router.get("/", auth, async (req, res) => {
  try {
    const { outlet_id } = req.query;
    const sql    = outlet_id ? BASE + " WHERE i.outlet_id=? ORDER BY o.name,c.name,p.name" : BASE + " ORDER BY o.name,c.name,p.name";
    const params = outlet_id ? [outlet_id] : [];
    res.json(await all(sql, params));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get("/alerts", auth, async (_, res) => {
  try {
    res.json(await all(
      BASE + " WHERE i.quantity <= i.low_stock_threshold ORDER BY i.quantity ASC"
    ));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put("/:product_id/:outlet_id", auth, async (req, res) => {
  try {
    const { quantity, low_stock_threshold, prev_qty, note } = req.body;
    const { product_id, outlet_id } = req.params;
    const qty = parseInt(quantity);
    if (isNaN(qty)) return res.status(400).json({ error: "Invalid quantity" });

    await run(
      `INSERT INTO inventory (product_id,outlet_id,quantity,low_stock_threshold)
       VALUES (?,?,?,?)
       ON CONFLICT(product_id,outlet_id) DO UPDATE
       SET quantity=excluded.quantity, low_stock_threshold=excluded.low_stock_threshold, updated_at=CURRENT_TIMESTAMP`,
      [product_id, outlet_id, qty, low_stock_threshold ?? 5]
    );

    const diff = qty - (prev_qty || 0);
    if (diff !== 0 || note) {
      await run(
        "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user) VALUES (?,?,?,?,?)",
        [product_id, outlet_id, diff, note || "", req.user.username]
      );
    }
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/inventory/overview — products + stock + days-of-cover, for the
// redesigned Inventory page. Separate from GET /, which stays as the plain
// inventory-row shape other code already depends on.
router.get("/overview", auth, async (req, res) => {
  try {
    const { outlet_id } = req.query;
    const rows = await all(
      `SELECT p.id, p.name, p.sku, p.price, c.name AS category_name, o.id AS outlet_id, o.name AS outlet_name,
              COALESCE(i.quantity,0) AS quantity, COALESCE(i.low_stock_threshold,5) AS threshold,
              COALESCE((
                SELECT -SUM(r.qty_added) FROM restock_log r
                WHERE r.product_id = p.id AND r.outlet_id = p.outlet_id
                  AND r.qty_added < 0 AND r.created_at >= datetime('now', '-30 days')
              ), 0) AS sold30d
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN outlets o ON o.id = p.outlet_id
       LEFT JOIN inventory i ON i.product_id = p.id AND i.outlet_id = p.outlet_id
       ${outlet_id ? "WHERE p.outlet_id = ?" : ""}
       ORDER BY o.name, p.name`,
      outlet_id ? [outlet_id] : []
    );
    res.json(rows.map(r => {
      const avgDaily = r.sold30d / 30;
      const daysOfCover = avgDaily > 0 ? Number((r.quantity / avgDaily).toFixed(1)) : null;
      return { ...r, daysOfCover };
    }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get("/log", auth, async (_, res) => {
  try {
    res.json(await all(`
      SELECT r.*, p.name AS product, o.name AS outlet
      FROM restock_log r
      JOIN products p ON p.id=r.product_id
      JOIN outlets  o ON o.id=r.outlet_id
      ORDER BY r.created_at DESC LIMIT 200
    `));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
