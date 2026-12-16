// Builds a fresh Express app for tests (no listen, no chat route).
// jest.mock("../db/database") must be called BEFORE requiring this file.
const express = require("express");

const buildApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/auth",      require("../routes/auth"));
  app.use("/api/catalog",   require("../routes/catalog"));
  app.use("/api/inventory", require("../routes/inventory"));
  app.use("/api/import",    require("../routes/import"));
  app.use("/api/approvals", require("../routes/approvals"));
  app.use("/api/usage",     require("../routes/usage"));
  app.use("/api/bills",     require("../routes/bills"));
  app.use("/api/agents",    require("../routes/agents"));
  app.use("/api/suppliers", require("../routes/suppliers"));
  app.use("/api/insights",  require("../routes/insights"));
  app.use("/api/analytics", require("../routes/analytics"));
  app.use("/api/dashboard", require("../routes/dashboard"));
  app.use("/api/demo",      require("../routes/demo"));
  app.get("/api/health",    (_, res) => res.json({ ok: true }));
  app.use((_, res) => res.status(404).json({ error: "Not found" }));
  app.use((err, _req, res, _next) => res.status(500).json({ error: "Internal server error" }));
  return app;
};

module.exports = { buildApp };
