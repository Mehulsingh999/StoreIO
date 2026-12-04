// backend/tests/policy.test.js
jest.mock("../db/database", () => ({
  run:     jest.fn(),
  get:     jest.fn(),
  all:     jest.fn(),
  batch:   jest.fn(),
  dbReady: Promise.resolve(),
}));

const db     = require("../db/database");
const policy = require("../policy");

beforeEach(() => {
  db.run.mockResolvedValue({ lastInsertRowid: 42, changes: 1 });
  db.get.mockResolvedValue(undefined);
  db.all.mockResolvedValue([]);
});

// ── Read tools ────────────────────────────────────────────────────────────────

describe("policy.gate — read tools", () => {
  test("always runs and logs 'allowed' to audit_log", async () => {
    const fakeTool = { run: jest.fn().mockResolvedValue({ ok: true }) };
    const outcome = await policy.gate("search_products", { query: "x" }, fakeTool, "boss");

    expect(outcome.decision).toBe("allowed");
    expect(outcome.result).toEqual({ ok: true });
    expect(fakeTool.run).toHaveBeenCalledWith({ query: "x" });
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO audit_log"),
      expect.arrayContaining(["search_products", JSON.stringify({ query: "x" }), "allowed"])
    );
  });
});

// ── adjust_stock ──────────────────────────────────────────────────────────────

describe("policy.gate — adjust_stock", () => {
  test("applies immediately when |delta| <= 10", async () => {
    const fakeTool = { apply: jest.fn().mockResolvedValue({ new_quantity: 15 }) };
    const outcome = await policy.gate("adjust_stock", { delta: 5 }, fakeTool, "boss");
    expect(outcome.decision).toBe("allowed");
    expect(fakeTool.apply).toHaveBeenCalledWith({ delta: 5 }, { user: "boss" });
  });

  test("applies immediately at the exact |delta| == 10 boundary", async () => {
    const fakeTool = { apply: jest.fn().mockResolvedValue({}) };
    const outcome = await policy.gate("adjust_stock", { delta: -10 }, fakeTool, "boss");
    expect(outcome.decision).toBe("allowed");
    expect(fakeTool.apply).toHaveBeenCalled();
  });

  test("holds for approval when delta > 10, without touching stock", async () => {
    const fakeTool = { apply: jest.fn() };
    const outcome = await policy.gate("adjust_stock", { delta: 11 }, fakeTool, "boss");
    expect(outcome.decision).toBe("held");
    expect(outcome.approvalId).toBe(42);
    expect(fakeTool.apply).not.toHaveBeenCalled();
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO approvals"),
      expect.arrayContaining(["adjustment"])
    );
  });

  test("holds for a large negative delta too", async () => {
    const fakeTool = { apply: jest.fn() };
    const outcome = await policy.gate("adjust_stock", { delta: -25 }, fakeTool, "boss");
    expect(outcome.decision).toBe("held");
    expect(fakeTool.apply).not.toHaveBeenCalled();
  });
});

// ── propose_order ─────────────────────────────────────────────────────────────

describe("policy.gate — propose_order", () => {
  test("never writes stock — always creates an approval, even for a tiny order", async () => {
    const fakeTool = { apply: jest.fn() };
    const input = { store_id: 1, lines: [{ sku: "A", qty: 1, unit_price: 1 }] };
    const outcome = await policy.gate("propose_order", input, fakeTool, "boss");
    expect(outcome.decision).toBe("held");
    expect(fakeTool.apply).not.toHaveBeenCalled();
  });

  test("flags needsReview when the order total exceeds $500", async () => {
    const input = { store_id: 1, lines: [{ sku: "A", qty: 100, unit_price: 10 }] }; // $1000
    const outcome = await policy.gate("propose_order", input, {}, "boss");
    expect(outcome.needsReview).toBe(true);
    expect(outcome.total).toBe(1000);
  });

  test("flags needsReview when a line is priced more than 10% above last known cost", async () => {
    db.get.mockResolvedValueOnce({ price: 10 }); // catalog-price fallback inside getLastKnownCost
    const input = { store_id: 1, lines: [{ sku: "A", qty: 1, unit_price: 12 }] }; // 20% over $10
    const outcome = await policy.gate("propose_order", input, {}, "boss");
    expect(outcome.needsReview).toBe(true);
    expect(outcome.flags[0]).toMatch(/more than 10% above/);
  });

  test("does not flag a small order priced at or below last known cost", async () => {
    db.get.mockResolvedValueOnce({ price: 10 });
    const input = { store_id: 1, lines: [{ sku: "A", qty: 1, unit_price: 10 }] };
    const outcome = await policy.gate("propose_order", input, {}, "boss");
    expect(outcome.needsReview).toBe(false);
    expect(outcome.total).toBe(10);
  });
});

// ── propose_transfer ──────────────────────────────────────────────────────────

describe("policy.gate — propose_transfer", () => {
  test("never writes stock — always creates an approval", async () => {
    const fakeTool = { apply: jest.fn() };
    const outcome = await policy.gate("propose_transfer", { sku: "A", qty: 5 }, fakeTool, "boss");
    expect(outcome.decision).toBe("held");
    expect(fakeTool.apply).not.toHaveBeenCalled();
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO approvals"),
      expect.arrayContaining(["transfer"])
    );
  });
});

describe("policy.gate — unknown tool", () => {
  test("throws rather than silently doing nothing", async () => {
    await expect(policy.gate("nonexistent", {}, {}, "boss")).rejects.toThrow(/Unknown tool/);
  });
});

// ── applyApproval ─────────────────────────────────────────────────────────────

describe("policy.applyApproval", () => {
  test("routes an 'adjustment' approval to adjust_stock.apply", async () => {
    const toolMap = { adjust_stock: { apply: jest.fn().mockResolvedValue({ done: true }) } };
    const approval = { type: "adjustment", payload: JSON.stringify({ delta: 20 }) };
    const result = await policy.applyApproval(approval, toolMap, "boss");
    expect(toolMap.adjust_stock.apply).toHaveBeenCalledWith({ delta: 20 }, { user: "boss" });
    expect(result).toEqual({ done: true });
  });

  test("routes an 'order' approval to propose_order.apply", async () => {
    const toolMap = { propose_order: { apply: jest.fn().mockResolvedValue({ received: true }) } };
    const approval = { type: "order", payload: JSON.stringify({ lines: [] }) };
    await policy.applyApproval(approval, toolMap, "boss");
    expect(toolMap.propose_order.apply).toHaveBeenCalled();
  });

  test("routes a 'transfer' approval to propose_transfer.apply", async () => {
    const toolMap = { propose_transfer: { apply: jest.fn().mockResolvedValue({ moved: true }) } };
    const approval = { type: "transfer", payload: JSON.stringify({ qty: 5 }) };
    await policy.applyApproval(approval, toolMap, "boss");
    expect(toolMap.propose_transfer.apply).toHaveBeenCalled();
  });

  test("throws on an unknown approval type", async () => {
    const approval = { type: "mystery", payload: "{}" };
    await expect(policy.applyApproval(approval, {}, "boss")).rejects.toThrow(/Unknown approval type/);
  });
});
