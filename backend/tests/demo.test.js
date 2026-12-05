// backend/tests/demo.test.js
const request = require("supertest");
const jwt = require("jsonwebtoken");

jest.mock("../db/database", () => ({
  run: jest.fn(), get: jest.fn(), all: jest.fn(), batch: jest.fn(fn => fn()), dbReady: Promise.resolve(),
}));
jest.mock("../demoData", () => ({
  loadDemoData: jest.fn(),
  clearDemoData: jest.fn(),
  demoStatus: jest.fn(),
}));

const demoData = require("../demoData");
const { buildApp } = require("./testServer");

const SECRET = "storeio-secret-change-me";
const token = jwt.sign({ id: 1, username: "mel", role: "admin" }, SECRET, { expiresIn: "1h" });
const auth = () => ({ Authorization: `Bearer ${token}` });

let app;
beforeEach(() => { jest.clearAllMocks(); app = buildApp(); });

describe("GET /api/demo/status", () => {
  test("returns 401 without auth", async () => {
    const res = await request(app).get("/api/demo/status");
    expect(res.status).toBe(401);
  });

  test("reports whether demo data is present", async () => {
    demoData.demoStatus.mockResolvedValue({ present: true });
    const res = await request(app).get("/api/demo/status").set(auth());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ present: true });
  });
});

describe("POST /api/demo/load", () => {
  test("loads demo data and reports what was created", async () => {
    demoData.loadDemoData.mockResolvedValue({ billsCreated: 4 });
    const res = await request(app).post("/api/demo/load").set(auth());
    expect(res.status).toBe(200);
    expect(res.body.billsCreated).toBe(4);
    expect(demoData.loadDemoData).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/demo/clear", () => {
  test("clears demo data", async () => {
    demoData.clearDemoData.mockResolvedValue({ bills: 4, suppliers: 3 });
    const res = await request(app).post("/api/demo/clear").set(auth());
    expect(res.status).toBe(200);
    expect(res.body.bills).toBe(4);
  });
});
