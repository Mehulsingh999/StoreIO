// backend/tests/rateLimiter.test.js
// The login rate limiter is skipped entirely under NODE_ENV=test (see
// routes/auth.js) so the rest of the suite can hammer /login freely — this
// file is the one place that flips NODE_ENV back off to exercise the real
// limiter. loginLimiter's in-memory store is created once per require of
// routes/auth.js, which Jest gives a fresh module registry for per test
// file, so this doesn't leak rate-limit state into any other test file.
const request = require("supertest");
const bcrypt = require("bcryptjs");

jest.mock("../db/database", () => ({
  run: jest.fn(), get: jest.fn(), all: jest.fn(), batch: jest.fn(), dbReady: Promise.resolve(),
}));

const db = require("../db/database");
const { buildApp } = require("./testServer");

const MOCK_USER = {
  id: 1, username: "mel", password_hash: bcrypt.hashSync("realpass", 4),
  role: "admin", outlet_id: null, active: 1,
};

let app;
let originalEnv;

beforeAll(() => {
  app = buildApp();
  originalEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "development"; // bypass the test-only skip
});

afterAll(() => { process.env.NODE_ENV = originalEnv; });

beforeEach(() => {
  db.run.mockResolvedValue({ lastInsertRowid: 1, changes: 1 });
  db.get.mockResolvedValue(undefined);
  db.all.mockResolvedValue([]);
  db.batch.mockImplementation(async (fn) => fn());
});

test("successful logins don't count against the limit, but 5 failures in the window block the 6th", async () => {
  for (let i = 0; i < 3; i++) {
    db.get.mockResolvedValueOnce(MOCK_USER);
    const res = await request(app).post("/api/auth/login").send({ username: "mel", password: "realpass" });
    expect(res.status).toBe(200);
  }

  for (let i = 0; i < 5; i++) {
    db.get.mockResolvedValueOnce(MOCK_USER);
    const res = await request(app).post("/api/auth/login").send({ username: "mel", password: "wrong" });
    expect(res.status).toBe(401);
  }

  db.get.mockResolvedValueOnce(MOCK_USER);
  const blocked = await request(app).post("/api/auth/login").send({ username: "mel", password: "wrong" });
  expect(blocked.status).toBe(429);
});
