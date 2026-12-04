// backend/tests/bills.test.js
const { checkMath } = require("../bills/mathCheck");
const { checkOcrRows } = require("../bills/ocrRowCheck");
const { auditLine } = require("../bills/priceAudit");
const { diceCoefficient, bestMatch } = require("../bills/fuzzyMatch");

// A word at a given row/column, sized like real OCR output.
const word = (text, row, col) => ({
  text,
  bbox: { x0: col * 60, x1: col * 60 + 50, y0: row * 30, y1: row * 30 + 20 },
});

describe("checkMath", () => {
  test("passes a bill whose arithmetic is internally consistent", () => {
    const bill = {
      lines: [{ qty: 2, unit_price: 5, line_total: 10 }, { qty: 3, unit_price: 4, line_total: 12 }],
      subtotal: 22, tax: 2, total: 24,
    };
    const result = checkMath(bill);
    expect(result.pass).toBe(true);
    expect(result.lineFailures).toEqual([]);
  });

  test("flags a line where qty * unit_price != line_total", () => {
    const bill = {
      lines: [{ qty: 2, unit_price: 5, line_total: 999 }],
      subtotal: 999, tax: 0, total: 999,
    };
    const result = checkMath(bill);
    expect(result.pass).toBe(false);
    expect(result.lineFailures).toEqual([0]);
  });

  test("tolerates rounding within ±0.02", () => {
    const bill = { lines: [{ qty: 3, unit_price: 3.33, line_total: 9.99 }], subtotal: 9.99, tax: 0, total: 9.99 };
    expect(checkMath(bill).pass).toBe(true);
  });

  test("flags subtotal mismatch even when every line is individually correct", () => {
    const bill = { lines: [{ qty: 1, unit_price: 10, line_total: 10 }], subtotal: 15, tax: 0, total: 15 };
    const result = checkMath(bill);
    expect(result.subtotalOk).toBe(false);
    expect(result.pass).toBe(false);
  });

  test("flags subtotal + tax != total", () => {
    const bill = { lines: [{ qty: 1, unit_price: 10, line_total: 10 }], subtotal: 10, tax: 1, total: 50 };
    expect(checkMath(bill).totalOk).toBe(false);
  });
});

// ── The core scenario from the spec: math passes, but two items' prices ────
// were swapped by the vision model relative to what's actually printed.
// The OCR row check must catch it even though checkMath sees nothing wrong.

describe("OCR row check catches swapped prices that pass the math check", () => {
  // Printed bill, row 1: "Widget A ... 10.00"   row 2: "Widget B ... 5.00"
  const ocrWords = [
    word("Widget", 1, 0), word("A", 1, 1), word("10.00", 1, 4),
    word("Widget", 2, 0), word("B", 2, 1), word("5.00", 2, 4),
  ];

  // Vision model swapped the prices — but kept qty*price=line_total
  // internally consistent for each (wrong) line, so checkMath passes.
  const swappedLines = [
    { description: "Widget A", qty: 1, unit_price: 5,  line_total: 5 },
    { description: "Widget B", qty: 1, unit_price: 10, line_total: 10 },
  ];

  test("checkMath sees no problem", () => {
    const bill = { lines: swappedLines, subtotal: 15, tax: 0, total: 15 };
    expect(checkMath(bill).pass).toBe(true);
  });

  test("checkOcrRows catches the swap", () => {
    const result = checkOcrRows(ocrWords, swappedLines);
    expect(result.pass).toBe(false);
    expect(result.mismatches).toEqual([0, 1]);
  });

  test("checkOcrRows passes when the prices are NOT swapped", () => {
    const correctLines = [
      { description: "Widget A", qty: 1, unit_price: 10, line_total: 10 },
      { description: "Widget B", qty: 1, unit_price: 5,  line_total: 5 },
    ];
    const result = checkOcrRows(ocrWords, correctLines);
    expect(result.pass).toBe(true);
    expect(result.mismatches).toEqual([]);
  });

  test("a line whose description can't be found in OCR text is 'not verified', not a hard failure", () => {
    const result = checkOcrRows(ocrWords, [{ description: "Nonexistent Item", qty: 1, unit_price: 1, line_total: 1 }]);
    expect(result.results[0].verified).toBe(false);
    expect(result.pass).toBeNull(); // nothing could be checked, not "it failed"
    expect(result.notVerified).toBe(true);
  });

  test("empty OCR word list (e.g. OCR produced nothing) is 'not verified', never crashes", () => {
    const result = checkOcrRows([], swappedLines);
    expect(result.pass).toBeNull();
    expect(result.notVerified).toBe(true);
  });
});

describe("auditLine — overcharge calculation", () => {
  test("flags and computes an overcharge > 3% above agreed price", () => {
    // agreed $10, billed $11, qty 20 -> (11-10)*20 = $20 overcharge
    const result = auditLine({ unit_price: 11, qty: 20, agreed_price: 10 });
    expect(result.overcharge).toBe(true);
    expect(result.amount).toBe(20);
  });

  test("does not flag a price within the 3% tolerance", () => {
    // 3% of 10 = 0.30 -> 10.30 is right at the line
    const result = auditLine({ unit_price: 10.30, qty: 5, agreed_price: 10 });
    expect(result.overcharge).toBe(false);
  });

  test("flags just over the 3% line", () => {
    const result = auditLine({ unit_price: 10.31, qty: 5, agreed_price: 10 });
    expect(result.overcharge).toBe(true);
    expect(result.amount).toBeCloseTo(1.55, 2); // (10.31-10)*5
  });

  test("returns null (no opinion) when there's no agreed price to compare against", () => {
    expect(auditLine({ unit_price: 50, qty: 1, agreed_price: null })).toBeNull();
  });
});

describe("fuzzy product matching", () => {
  test("identical names score 1", () => {
    expect(diceCoefficient("Dark Roast Blend", "Dark Roast Blend")).toBe(1);
  });

  test("reordered/abbreviated names still score highly", () => {
    expect(diceCoefficient("Dark Roast 1lb Bag", "Dark Roast Blend")).toBeGreaterThan(0.4);
  });

  test("unrelated names score low", () => {
    expect(diceCoefficient("Dark Roast Blend", "Paper Towels")).toBeLessThan(0.2);
  });

  test("bestMatch picks the closer of two candidates", () => {
    const candidates = [{ id: 1, name: "Green Tea Box" }, { id: 2, name: "Dark Roast Blend" }];
    const match = bestMatch("Dark Roast 1lb", candidates);
    expect(match.candidate.id).toBe(2);
  });

  test("bestMatch returns null (→ 'new product') below the threshold", () => {
    const candidates = [{ id: 1, name: "Green Tea Box" }];
    expect(bestMatch("Completely Different Widget", candidates)).toBeNull();
  });
});
