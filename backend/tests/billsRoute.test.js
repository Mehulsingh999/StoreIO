// backend/tests/billsRoute.test.js
const request = require("supertest");
const jwt     = require("jsonwebtoken");

jest.mock("../db/database", () => ({
  run:     jest.fn(),
  get:     jest.fn(),
  all:     jest.fn(),
  batch:   jest.fn(),
  dbReady: Promise.resolve(),
}));
jest.mock("../bills/runOcr");

const db     = require("../db/database");
const runOcr = require("../bills/runOcr");

const SECRET     = "storeio-secret-change-me";
const adminToken = jwt.sign({ id: 1, username: "boss", role: "admin", outlet_id: null }, SECRET, { expiresIn: "1h" });

const toolUseResponse = (bill) => ({
  content: [{ type: "tool_use", id: "call_1", name: "record_bill", input: bill }],
  usage: { input_tokens: 500, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
});

const fakeResponse = (json) => ({ ok: true, json: async () => json });

let app;
let fetchCalls;

// routes/bills.js writes the uploaded file to disk next to DB_PATH — point
// that somewhere disposable inside the test tree rather than the real
// default ("/data/..."), so tests never touch anything outside the repo.
const path = require("path");
const fs   = require("fs");
const TEST_BILLS_ROOT = path.join(__dirname, ".tmp-bills-test");

beforeAll(() => {
  process.env.DB_PATH = path.join(TEST_BILLS_ROOT, "store.db");
  app = require("./testServer").buildApp();
});
afterAll(() => { fs.rmSync(TEST_BILLS_ROOT, { recursive: true, force: true }); });
beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-not-real";
  db.run.mockResolvedValue({ lastInsertRowid: 1, changes: 1 });
  db.get.mockResolvedValue(undefined);
  db.all.mockResolvedValue([]);
  db.batch.mockImplementation(async (fn) => fn());
  fetchCalls = [];
});

const CLEAN_BILL = {
  supplier: "Acme Wholesale", invoice_number: "INV-1", date: "2026-01-01",
  lines: [{ description: "Dark Roast", sku: "BEV-COF-001", qty: 2, unit_price: 5, line_total: 10, printed_row: 1 }],
  subtotal: 10, tax: 0, total: 10,
};

const upload = (storeId = 1) =>
  request(app)
    .post("/api/bills")
    .set("Authorization", `Bearer ${adminToken}`)
    .field("store_id", String(storeId))
    .attach("file", Buffer.from("fake-image-bytes"), { filename: "bill.jpg", contentType: "image/jpeg" });

describe("POST /api/bills", () => {
  test("returns 401 without auth", async () => {
    const res = await request(app).post("/api/bills").field("store_id", "1");
    expect(res.status).toBe(401);
  });

  test("returns 400 without a file", async () => {
    const res = await request(app).post("/api/bills").set("Authorization", `Bearer ${adminToken}`).field("store_id", "1");
    expect(res.status).toBe(400);
  });

  test("returns 400 without store_id", async () => {
    const res = await request(app).post("/api/bills").set("Authorization", `Bearer ${adminToken}`)
      .attach("file", Buffer.from("x"), { filename: "bill.jpg", contentType: "image/jpeg" });
    expect(res.status).toBe(400);
  });

  test("a clean bill (math + OCR both pass) is 'verified' with a single model call", async () => {
    runOcr.extractWords.mockResolvedValue([
      { text: "Dark", bbox: { x0: 0, y0: 0, x1: 40, y1: 20 } },
      { text: "Roast", bbox: { x0: 45, y0: 0, x1: 90, y1: 20 } },
      { text: "10.00", bbox: { x0: 95, y0: 0, x1: 140, y1: 20 } },
    ]);
    global.fetch = jest.fn(async () => { fetchCalls.push(1); return fakeResponse(toolUseResponse(CLEAN_BILL)); });

    const res = await upload();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("verified");
    expect(res.body.checks.escalated).toBe(false);
    expect(fetchCalls).toHaveLength(1); // no escalation needed
  });

  test("OCR mismatch escalates to the strong model, which then passes", async () => {
    // Real OCR of the image: the printed price is 10.00
    runOcr.extractWords.mockResolvedValue([
      { text: "Dark", bbox: { x0: 0, y0: 0, x1: 40, y1: 20 } },
      { text: "Roast", bbox: { x0: 45, y0: 0, x1: 90, y1: 20 } },
      { text: "10.00", bbox: { x0: 95, y0: 0, x1: 140, y1: 20 } },
    ]);

    const wrongFirstRead = { ...CLEAN_BILL, lines: [{ ...CLEAN_BILL.lines[0], unit_price: 999, line_total: 1998 }], subtotal: 1998, total: 1998 };
    let call = 0;
    global.fetch = jest.fn(async () => {
      call++;
      fetchCalls.push(call);
      return fakeResponse(toolUseResponse(call === 1 ? wrongFirstRead : CLEAN_BILL));
    });

    const res = await upload();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("escalated");
    expect(res.body.checks.escalated).toBe(true);
    expect(fetchCalls).toHaveLength(2); // haiku, then sonnet retry
  });

  test("still failing after escalation -> needs_human", async () => {
    runOcr.extractWords.mockResolvedValue([
      { text: "Dark", bbox: { x0: 0, y0: 0, x1: 40, y1: 20 } },
      { text: "Roast", bbox: { x0: 45, y0: 0, x1: 90, y1: 20 } },
      { text: "10.00", bbox: { x0: 95, y0: 0, x1: 140, y1: 20 } },
    ]);
    const wrongRead = { ...CLEAN_BILL, lines: [{ ...CLEAN_BILL.lines[0], unit_price: 999, line_total: 1998 }], subtotal: 1998, total: 1998 };
    global.fetch = jest.fn(async () => fakeResponse(toolUseResponse(wrongRead))); // wrong both times

    const res = await upload();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("needs_human");
  });

  test("an overcharged line creates a credit_request approval alongside receive_bill", async () => {
    runOcr.extractWords.mockResolvedValue([
      { text: "Dark", bbox: { x0: 0, y0: 0, x1: 40, y1: 20 } },
      { text: "Roast", bbox: { x0: 45, y0: 0, x1: 90, y1: 20 } },
      { text: "11.00", bbox: { x0: 95, y0: 0, x1: 140, y1: 20 } },
    ]);
    // billed $11, agreed $10 -> overcharge
    const overchargedBill = { ...CLEAN_BILL, lines: [{ ...CLEAN_BILL.lines[0], unit_price: 11, line_total: 22 }], subtotal: 22, total: 22 };
    global.fetch = jest.fn(async () => fakeResponse(toolUseResponse(overchargedBill)));
    db.get.mockImplementation(async (sql) => {
      if (sql.includes("supplier_prices")) return { agreed_price: 10 };
      return undefined;
    });

    const res = await upload();
    expect(res.status).toBe(200);
    expect(res.body.creditApprovalId).not.toBeNull();
    expect(res.body.totalOvercharge).toBeCloseTo(2, 2); // (11-10)*2 qty
  });
});
