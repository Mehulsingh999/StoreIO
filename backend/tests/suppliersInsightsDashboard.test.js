// backend/tests/suppliersInsightsDashboard.test.js
const request = require("supertest");
const jwt     = require("jsonwebtoken");

jest.mock("../db/database", () => ({
  run:     jest.fn(),
  get:     jest.fn(),
  all:     jest.fn(),
  batch:   jest.fn(),
  dbReady: Promise.resolve(),
}));

const db           = require("../db/database");
const { buildApp } = require("./testServer");

const SECRET     = "storeio-secret-change-me";
const adminToken = jwt.sign({ id: 1, username: "boss", role: "admin", outlet_id: null }, SECRET, { expiresIn: "1h" });
const auth = () => ({ Authorization: `Bearer ${adminToken}` });

let app;
beforeAll(() => { app = buildApp(); });
beforeEach(() => {
  db.run.mockResolvedValue({ lastInsertRowid: 1, changes: 1 });
  db.get.mockResolvedValue(undefined);
  db.all.mockResolvedValue([]);
  db.batch.mockImplementation(async (fn) => fn());
});

describe("GET /api/suppliers", () => {
  test("returns 401 without auth", async () => {
    expect((await request(app).get("/api/suppliers")).status).toBe(401);
  });

  test("attaches total_overcharge computed from credit_request approvals", async () => {
    db.all.mockImplementation(async (sql) => {
      if (sql.includes("FROM suppliers")) return [{ id: 1, name: "Acme", email: "", contact: "" }];
      if (sql.includes("credit_request")) return [{ payload: JSON.stringify({ supplier_id: 1, total_overcharge: 25.5 }) }];
      return [];
    });
    const res = await request(app).get("/api/suppliers").set(auth());
    expect(res.status).toBe(200);
    expect(res.body[0].total_overcharge).toBe(25.5);
  });
});

describe("GET /api/suppliers/:id", () => {
  test("404s for a non-existent supplier", async () => {
    db.get.mockResolvedValueOnce(undefined);
    const res = await request(app).get("/api/suppliers/999").set(auth());
    expect(res.status).toBe(404);
  });
});

describe("GET /api/insights", () => {
  test("returns 401 without auth", async () => {
    expect((await request(app).get("/api/insights")).status).toBe(401);
  });

  test("filters by store_id when provided", async () => {
    await request(app).get("/api/insights?store_id=2").set(auth());
    expect(db.all).toHaveBeenCalledWith(expect.stringContaining("store_id IS NULL OR store_id = ?"), ["2"]);
  });
});

describe("GET /api/dashboard/today", () => {
  test("returns 401 without auth", async () => {
    expect((await request(app).get("/api/dashboard/today")).status).toBe(401);
  });

  test("sums this month's overcharges into moneyCaughtMonth, excludes older ones", async () => {
    const thisMonth = new Date().toISOString();
    const lastYear = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
    db.all.mockResolvedValueOnce([
      { payload: JSON.stringify({ total_overcharge: 10 }), created_at: thisMonth },
      { payload: JSON.stringify({ total_overcharge: 999 }), created_at: lastYear },
    ]);
    db.get.mockResolvedValue({ c: 3 });

    const res = await request(app).get("/api/dashboard/today").set(auth());
    expect(res.status).toBe(200);
    expect(res.body.moneyCaughtMonth).toBe(10);
    expect(res.body.overchargesFound).toBe(2); // both counted regardless of date
  });
});
