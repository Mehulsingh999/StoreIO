// backend/tests/approvals.test.js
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

const SECRET       = "storeio-secret-change-me";
const managerToken = jwt.sign({ id: 2, username: "mgr", role: "manager", outlet_id: null }, SECRET, { expiresIn: "1h" });
const auth = () => ({ Authorization: `Bearer ${managerToken}` });

let app;
beforeAll(() => { app = buildApp(); });
beforeEach(() => {
  db.run.mockResolvedValue({ lastInsertRowid: 1, changes: 1 });
  db.get.mockResolvedValue(undefined);
  db.all.mockResolvedValue([]);
  db.batch.mockImplementation(async (fn) => fn());
});

const PENDING_ADJUSTMENT = {
  id: 7, type: "adjustment", status: "pending", created_by: "boss", reason: "too big",
  payload: JSON.stringify({ sku: "X", store: "Downtown", store_id: 1, product_id: 3, product_name: "Widget", delta: 25, reason: "recount" }),
};

// ── GET /api/approvals ─────────────────────────────────────────────────────────

describe("GET /api/approvals", () => {
  test("returns approvals with payload parsed back into an object", async () => {
    db.all.mockResolvedValueOnce([PENDING_ADJUSTMENT]);
    const res = await request(app).get("/api/approvals").set(auth());
    expect(res.status).toBe(200);
    expect(res.body[0].payload).toEqual(JSON.parse(PENDING_ADJUSTMENT.payload));
  });

  test("filters by status query param", async () => {
    await request(app).get("/api/approvals?status=pending").set(auth());
    expect(db.all).toHaveBeenCalledWith(expect.stringContaining("WHERE status=?"), ["pending"]);
  });

  test("returns 401 without auth", async () => {
    const res = await request(app).get("/api/approvals");
    expect(res.status).toBe(401);
  });
});

// ── POST /api/approvals/:id/approve ────────────────────────────────────────────

describe("POST /api/approvals/:id/approve", () => {
  test("applies the stock change and marks approved", async () => {
    db.get
      .mockResolvedValueOnce(PENDING_ADJUSTMENT)  // approval lookup
      .mockResolvedValueOnce({ quantity: 10 });    // adjust_stock.apply's prev-quantity lookup

    const res = await request(app).post("/api/approvals/7/approve").set(auth());
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // inventory actually moved: 10 + delta(25) = 35
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO inventory"),
      expect.arrayContaining([3, 1, 35])
    );
    // approval flipped to approved, recording who decided it
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE approvals SET status='approved'"),
      expect.arrayContaining(["mgr", 7])
    );
  });

  test("404s for a non-existent approval", async () => {
    db.get.mockResolvedValueOnce(undefined);
    const res = await request(app).post("/api/approvals/999/approve").set(auth());
    expect(res.status).toBe(404);
  });

  test("400s and does not touch stock when already decided", async () => {
    db.get.mockResolvedValueOnce({ ...PENDING_ADJUSTMENT, status: "approved" });
    const res = await request(app).post("/api/approvals/7/approve").set(auth());
    expect(res.status).toBe(400);
    expect(db.run).not.toHaveBeenCalledWith(expect.stringContaining("INSERT INTO inventory"), expect.anything());
  });

  test("returns 401 without auth", async () => {
    const res = await request(app).post("/api/approvals/7/approve");
    expect(res.status).toBe(401);
  });
});

// ── POST /api/approvals/:id/reject ─────────────────────────────────────────────

describe("POST /api/approvals/:id/reject", () => {
  test("marks rejected WITHOUT ever touching inventory — stock only changes on approve", async () => {
    db.get.mockResolvedValueOnce(PENDING_ADJUSTMENT);
    const res = await request(app).post("/api/approvals/7/reject").set(auth());
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE approvals SET status='rejected'"),
      expect.arrayContaining(["mgr", 7])
    );
    expect(db.run).not.toHaveBeenCalledWith(expect.stringContaining("INSERT INTO inventory"), expect.anything());
  });

  test("404s for a non-existent approval", async () => {
    db.get.mockResolvedValueOnce(undefined);
    const res = await request(app).post("/api/approvals/999/reject").set(auth());
    expect(res.status).toBe(404);
  });

  test("400s when already decided", async () => {
    db.get.mockResolvedValueOnce({ ...PENDING_ADJUSTMENT, status: "rejected" });
    const res = await request(app).post("/api/approvals/7/reject").set(auth());
    expect(res.status).toBe(400);
  });

  test("returns 401 without auth", async () => {
    const res = await request(app).post("/api/approvals/7/reject");
    expect(res.status).toBe(401);
  });
});
