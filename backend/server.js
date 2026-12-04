// backend/server.js

require("./loadEnv").loadEnv();
const express = require("express");
const cors = require("cors");
const { dbReady } = require("./db/database");

const app = express();

// Always-allowed local dev origins, regardless of environment — allowing
// "localhost" here can't be abused against a real deployed user, since it
// only matches requests actually originating from the requester's own machine.
const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

const configuredOrigins = (process.env.FRONTEND_URL || "")
  .split(",")
  .map(s => s.trim().replace(/\/$/, "")) // Origin headers never have a trailing slash
  .filter(Boolean);

const ALLOWED_ORIGINS = new Set([...DEV_ORIGINS, ...configuredOrigins]);

const corsOptions = {
  origin: (origin, cb) => {
    if (!origin) return cb(null, true); // non-browser clients (curl, health checks) send no Origin
    if (ALLOWED_ORIGINS.has(origin)) return cb(null, true);
    console.log("CORS rejected origin:", origin, "| allowed:", [...ALLOWED_ORIGINS]);
    return cb(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

app.use(express.json({ limit: "10mb" }));

// Health check — no auth needed
app.get("/api/health", (_, res) => res.json({ ok: true, ts: Date.now() }));

app.use("/api/auth",      require("./routes/auth"));
app.use("/api/catalog",   require("./routes/catalog"));
app.use("/api/inventory", require("./routes/inventory"));
app.use("/api/import",    require("./routes/import"));
app.use("/api/approvals", require("./routes/approvals"));
app.use("/api/usage",     require("./routes/usage"));
app.use("/api/bills",     require("./routes/bills"));
app.use("/api/agents",    require("./routes/agents"));
app.use("/api/suppliers", require("./routes/suppliers"));
app.use("/api/insights",  require("./routes/insights"));
app.use("/api/dashboard", require("./routes/dashboard"));
app.use("/api/chat",      require("./routes/chat"));

// 404 catch-all
app.use((_, res) => res.status(404).json({ error: "Not found" }));

// Global error handler
app.use((err, _req, res, _next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
});

const PORT = process.env.PORT || 3001;

dbReady
  .then(() => {
    console.log("FRONTEND_URL:", process.env.FRONTEND_URL || "(not set)");
    console.log("NODE_ENV:", process.env.NODE_ENV || "(not set)");
    console.log("ANTHROPIC_API_KEY:", process.env.ANTHROPIC_API_KEY ? "set" : "NOT SET");
    require("./cron").start();
    app.listen(PORT, () => console.log(`\n🟢 StoreIO API → http://localhost:${PORT}\n`));
  })
  .catch(e => {
    console.error("❌ Database init failed:", e.message);
    process.exit(1);
  });
