// backend/tests/agents.test.js
const { daysOfCover, decideAction, calcRestockQty, calcSpareQty } = require("../agents/restockLogic");
const { detectPriceCreep, detectRepeatedOvercharges, detectShrink } = require("../agents/anomalyLogic");
const { factCheckEmail, detectJudgeFlip } = require("../agents/creditEmailLogic");

// ── Restock Agent: days_of_cover ───────────────────────────────────────────────

describe("daysOfCover", () => {
  test("on_hand / (sold_30d / 30)", () => {
    // 90 on hand, 30 units sold over 30 days -> 1/day -> 90 days of cover
    expect(daysOfCover(90, 30)).toBeCloseTo(90, 5);
  });

  test("higher sales velocity means fewer days of cover for the same stock", () => {
    expect(daysOfCover(100, 300)).toBeLessThan(daysOfCover(100, 30));
  });

  test("zero sales velocity returns Infinity rather than dividing by zero", () => {
    expect(daysOfCover(50, 0)).toBe(Infinity);
  });
});

// ── Restock Agent: transfer vs order decision ──────────────────────────────────

describe("decideAction — transfer vs order", () => {
  test("does nothing when days of cover is at or above the low threshold (7)", () => {
    expect(decideAction({ daysOfCover: 7 }).action).toBe("none");
    expect(decideAction({ daysOfCover: 30 }).action).toBe("none");
  });

  test("prefers a transfer when another store has surplus (>21 days)", () => {
    const result = decideAction({
      daysOfCover: 3,
      otherStores: [{ store: "Lakeside", daysOfCover: 25 }],
      cheapestSupplier: { supplierId: 1, supplierName: "Acme", agreedPrice: 5 },
    });
    expect(result.action).toBe("transfer");
    expect(result.fromStore).toBe("Lakeside");
  });

  test("picks the store with the MOST surplus when several qualify", () => {
    const result = decideAction({
      daysOfCover: 3,
      otherStores: [
        { store: "Lakeside", daysOfCover: 22 },
        { store: "Northgate", daysOfCover: 40 },
      ],
      cheapestSupplier: null,
    });
    expect(result.fromStore).toBe("Northgate");
  });

  test("orders from the cheapest supplier when no store has surplus", () => {
    const result = decideAction({
      daysOfCover: 3,
      otherStores: [{ store: "Lakeside", daysOfCover: 10 }], // low itself, not a donor
      cheapestSupplier: { supplierId: 2, supplierName: "Acme Wholesale", agreedPrice: 9.5 },
    });
    expect(result.action).toBe("order");
    expect(result.supplier.supplierName).toBe("Acme Wholesale");
  });

  test("does nothing (can't act) when below threshold but no donor and no supplier price", () => {
    const result = decideAction({ daysOfCover: 2, otherStores: [], cheapestSupplier: null });
    expect(result.action).toBe("none");
  });

  test("a store with exactly 21 days of cover is NOT a donor (threshold is 'more than')", () => {
    const result = decideAction({
      daysOfCover: 3,
      otherStores: [{ store: "Lakeside", daysOfCover: 21 }],
      cheapestSupplier: { supplierId: 1, supplierName: "Acme", agreedPrice: 5 },
    });
    expect(result.action).toBe("order"); // falls through to ordering, not transfer
  });
});

describe("calcRestockQty / calcSpareQty", () => {
  test("orders enough to reach the target days of cover", () => {
    // avgDaily=2, onHand=10, target=21 -> ceil(2*21-10)=32
    expect(calcRestockQty(2, 10, 21)).toBe(32);
  });

  test("never proposes zero or negative quantity", () => {
    expect(calcRestockQty(1, 1000, 21)).toBe(1);
  });

  test("a donor can't go below its own 21-day cushion", () => {
    // avgDaily=1, onHand=100 -> keep 21 -> spare = 100-21 = 79
    expect(calcSpareQty(1, 100, 21)).toBe(79);
  });

  test("spare quantity is never negative", () => {
    expect(calcSpareQty(5, 10, 21)).toBe(0);
  });
});

// ── Anomaly Watcher: price creep ───────────────────────────────────────────────

describe("detectPriceCreep", () => {
  const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

  test("flags a price that rose more than 10% within the last 90 days", () => {
    const history = [{ price: 10, date: daysAgo(80) }, { price: 11.50, date: daysAgo(1) }];
    const result = detectPriceCreep(history);
    expect(result.creep).toBe(true);
    expect(result.pctChange).toBeCloseTo(0.15, 2);
  });

  test("does not flag a price rise at or under 10%", () => {
    const history = [{ price: 10, date: daysAgo(80) }, { price: 11.00, date: daysAgo(1) }];
    expect(detectPriceCreep(history).creep).toBe(false);
  });

  test("ignores price points older than the 90-day window", () => {
    // Only one point falls inside the window -> nothing to compare.
    const history = [{ price: 1, date: daysAgo(400) }, { price: 100, date: daysAgo(1) }];
    expect(detectPriceCreep(history).creep).toBe(false);
  });

  test("a falling price is never flagged as creep", () => {
    const history = [{ price: 20, date: daysAgo(80) }, { price: 15, date: daysAgo(1) }];
    expect(detectPriceCreep(history).creep).toBe(false);
  });

  test("no history at all -> not creep, no crash", () => {
    expect(detectPriceCreep([]).creep).toBe(false);
  });
});

describe("detectRepeatedOvercharges", () => {
  const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

  test("flags 2 or more overcharges within the window", () => {
    const result = detectRepeatedOvercharges([{ date: daysAgo(10) }, { date: daysAgo(40) }]);
    expect(result.repeated).toBe(true);
    expect(result.count).toBe(2);
  });

  test("does not flag a single isolated overcharge", () => {
    expect(detectRepeatedOvercharges([{ date: daysAgo(10) }]).repeated).toBe(false);
  });
});

describe("detectShrink", () => {
  test("flags a decrease well above both the unit and percentage floor", () => {
    const result = detectShrink({ totalDecrease: 50, totalSales: 20 });
    expect(result.shrink).toBe(true);
    expect(result.amount).toBe(30);
  });

  test("does not flag when sales fully explain the decrease", () => {
    expect(detectShrink({ totalDecrease: 50, totalSales: 50 }).shrink).toBe(false);
  });
});

// ── Credit email: fact-check ────────────────────────────────────────────────────

describe("factCheckEmail", () => {
  const GOOD = "Hello,\n\nWe found a $42.50 overcharge on invoice INV-9. Please issue a credit by June 1, 2026.\n\nThanks.";

  test("passes a well-formed draft with amount, invoice, date ask, and no rude language", () => {
    const result = factCheckEmail(GOOD, { expectedAmount: 42.50, invoiceNumber: "INV-9" });
    expect(result.pass).toBe(true);
  });

  test("fails when the stated amount doesn't match the computed overcharge", () => {
    const result = factCheckEmail(GOOD, { expectedAmount: 999, invoiceNumber: "INV-9" });
    expect(result.amountOk).toBe(false);
    expect(result.pass).toBe(false);
  });

  test("fails when the invoice number is missing from the draft", () => {
    const result = factCheckEmail(GOOD, { expectedAmount: 42.50, invoiceNumber: "INV-404" });
    expect(result.invoiceOk).toBe(false);
  });

  test("fails when there's no specific date ask", () => {
    const noDate = "Hello,\n\nWe found a $42.50 overcharge on invoice INV-9. Please issue a credit soon.\n\nThanks.";
    const result = factCheckEmail(noDate, { expectedAmount: 42.50, invoiceNumber: "INV-9" });
    expect(result.hasDateAsk).toBe(false);
    expect(result.pass).toBe(false);
  });

  test("fails when the draft contains a banned rude phrase", () => {
    const rude = GOOD + " This is unacceptable.";
    const result = factCheckEmail(rude, { expectedAmount: 42.50, invoiceNumber: "INV-9" });
    expect(result.noRudeWords).toBe(false);
    expect(result.bannedPhraseFound).toBe("unacceptable");
  });
});

describe("detectJudgeFlip — position-bias check", () => {
  test("consistent winner across both orderings is trusted", () => {
    // Shown (A,B) -> picks "first" (A). Shown (B,A) -> picks "second" (A again).
    const result = detectJudgeFlip("first", "second");
    expect(result.flipped).toBe(false);
    expect(result.winner).toBe("A");
  });

  test("a winner that flips with display order is NOT trusted — show both to the owner", () => {
    // Shown (A,B) -> picks "first" (A). Shown (B,A) -> picks "first" again, which is now B.
    const result = detectJudgeFlip("first", "first");
    expect(result.flipped).toBe(true);
    expect(result.winner).toBeNull();
  });
});
