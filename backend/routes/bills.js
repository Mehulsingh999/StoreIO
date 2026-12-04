// backend/routes/bills.js
const router = require("express").Router();
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { run, get, all } = require("../db/database");
const { auth } = require("../middleware/auth");
const { pdfFirstPageToPng } = require("../bills/pdfToImage");
const { processBill } = require("../bills/pipeline");

const DB_PATH = process.env.DB_PATH || "/data/store.db";
const billsDir = () => path.resolve(path.dirname(DB_PATH), "bills");

const ACCEPTED = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf",
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_, file, cb) => cb(null, Boolean(ACCEPTED[file.mimetype])),
});

// POST /api/bills — multipart: file, store_id
router.post("/", auth, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded, or file type not allowed (jpg, png, webp, pdf only, max 10MB)" });
  const storeId = parseInt(req.body.store_id);
  if (!storeId) return res.status(400).json({ error: "store_id required" });

  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (!anthropicKey) return res.status(500).json({ error: "ANTHROPIC_API_KEY not set in environment" });

  try {
    const ext = ACCEPTED[req.file.mimetype];
    let imageBuffer = req.file.buffer;
    let mediaType = req.file.mimetype;

    if (ext === "pdf") {
      imageBuffer = await pdfFirstPageToPng(req.file.buffer);
      mediaType = "image/png";
    }

    const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext === "pdf" ? "png" : ext}`;
    const imagePath = path.join("bills", filename);
    const dir = billsDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, filename), imageBuffer);

    const result = await processBill({
      imageBuffer, mediaType, imagePath, storeId,
      apiKey: anthropicKey, user: req.user.username,
    });

    res.json(result);
  } catch (e) {
    console.error("Bill processing error:", e);
    res.status(500).json({ error: e.message });
  }
});

const BILL_SELECT = `
  SELECT b.*, s.name AS supplier_name, o.name AS store_name
  FROM bills b
  LEFT JOIN suppliers s ON s.id = b.supplier_id
  JOIN outlets o ON o.id = b.store_id
`;

const withLines = async (bill) => {
  const lines = await all("SELECT * FROM bill_lines WHERE bill_id = ? ORDER BY id", [bill.id]);
  return { ...bill, checks: bill.checks ? JSON.parse(bill.checks) : null, lines };
};

// GET /api/bills
router.get("/", auth, async (_, res) => {
  try {
    const bills = await all(BILL_SELECT + " ORDER BY b.created_at DESC");
    res.json(await Promise.all(bills.map(withLines)));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/bills/:id
router.get("/:id", auth, async (req, res) => {
  try {
    const bill = await get(BILL_SELECT + " WHERE b.id = ?", [req.params.id]);
    if (!bill) return res.status(404).json({ error: "Bill not found" });
    res.json(await withLines(bill));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/bills/:id/image
router.get("/:id/image", auth, async (req, res) => {
  try {
    const bill = await get("SELECT image_path FROM bills WHERE id = ?", [req.params.id]);
    if (!bill) return res.status(404).json({ error: "Bill not found" });
    const fullPath = path.resolve(path.dirname(DB_PATH), bill.image_path);
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: "Image file not found on disk" });
    res.sendFile(fullPath);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
