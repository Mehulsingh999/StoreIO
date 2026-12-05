// backend/tests/usage.test.js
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

describe("GET /api/usage/summary", () => {
  test("returns 401 without auth", async () => {
    const res = await request(app).get("/api/usage/summary");
    expect(res.status).toBe(401);
  });

  test("computes cache_hit_rate from read vs total prompt tokens", async () => {
    db.get
      .mockResolvedValueOnce({ requests: 10, cost: 0.5, input_tokens: 100, output_tokens: 50, cache_read_tokens: 900, cache_write_tokens: 0 }) // today
      .mockResolvedValueOnce({ requests: 100, cost: 5, input_tokens: 1000, output_tokens: 500, cache_read_tokens: 9000, cache_write_tokens: 0 }); // month

    const res = await request(app).get("/api/usage/summary").set(auth());
    expect(res.status).toBe(200);
    // today: 900 / (100 + 900 + 0) = 0.9
    expect(res.body.today.cache_hit_rate).toBeCloseTo(0.9, 4);
    expect(res.body.today.requests).toBe(10);
    expect(res.body.month.requests).toBe(100);
  });

  test("cache_hit_rate is 0 (not NaN) when there are no requests yet", async () => {
    db.get.mockResolvedValue({ requests: 0, cost: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 });
    const res = await request(app).get("/api/usage/summary").set(auth());
    expect(res.body.today.cache_hit_rate).toBe(0);
    expect(res.body.month.cache_hit_rate).toBe(0);
  });

  test("queries today with a start-of-day boundary and month with start-of-month", async () => {
    db.get.mockResolvedValue({ requests: 0, cost: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 });
    await request(app).get("/api/usage/summary").set(auth());
    expect(db.get).toHaveBeenNthCalledWith(1, expect.stringContaining("start of day"));
    expect(db.get).toHaveBeenNthCalledWith(2, expect.stringContaining("start of month"));
  });
});
