// backend/routes/auth.js
const router    = require("express").Router();
const bcrypt    = require("bcryptjs");
const jwt       = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { get }   = require("../db/database");

const SECRET = process.env.JWT_SECRET || "storeio-secret-change-me";

// 5 failed attempts per IP per 15 minutes. skipSuccessfulRequests means a
// correct login doesn't count against the limit — only wrong passwords do.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test", // jest runs hundreds of /login calls from one "IP"
  message: { error: "Too many failed login attempts. Try again in 15 minutes." },
});

router.post("/login", loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: "Username and password required" });

    const user = await get("SELECT * FROM users WHERE username=?", [username]);
    if (!user || user.active === 0 || !bcrypt.compareSync(password, user.password_hash))
      return res.status(401).json({ error: "Invalid credentials" });

    const payload = {
      id: user.id, username: user.username, role: user.role, outlet_id: user.outlet_id,
      display_name: user.display_name || user.username,
    };
    const token = jwt.sign(payload, SECRET, { expiresIn: "24h" });
    res.json({ token, user: payload });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
