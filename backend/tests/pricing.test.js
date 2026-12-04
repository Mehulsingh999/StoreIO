// backend/tests/pricing.test.js
const { calcCost, rateFor } = require("../pricing");

describe("rateFor", () => {
  test("known models return their own rate", () => {
    expect(rateFor("claude-haiku-4-5")).toEqual({ input: 1, output: 5 });
    expect(rateFor("claude-sonnet-4-6")).toEqual({ input: 3, output: 15 });
  });

  test("unknown model falls back to the sonnet-tier default rate", () => {
    expect(rateFor("some-future-model")).toEqual({ input: 3, output: 15 });
  });
});

describe("calcCost", () => {
  test("input + output only (no cache)", () => {
    const cost = calcCost("claude-haiku-4-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 });
    expect(cost).toBeCloseTo(1 + 5, 6); // $1 input + $5 output
  });

  test("cache write costs 1.25x the base input rate", () => {
    const cost = calcCost("claude-haiku-4-5", { cache_creation_input_tokens: 1_000_000 });
    expect(cost).toBeCloseTo(1.25, 6);
  });

  test("cache read costs 0.1x the base input rate", () => {
    const cost = calcCost("claude-haiku-4-5", { cache_read_input_tokens: 1_000_000 });
    expect(cost).toBeCloseTo(0.1, 6);
  });

  test("a fully cache-hit request is far cheaper than a cold one", () => {
    const cold = calcCost("claude-sonnet-4-6", { input_tokens: 500_000, output_tokens: 10_000 });
    const warm = calcCost("claude-sonnet-4-6", { cache_read_tokens: 500_000, cache_read_input_tokens: 500_000, output_tokens: 10_000 });
    expect(warm).toBeLessThan(cold);
  });

  test("missing usage fields default to 0 (no NaN)", () => {
    expect(calcCost("claude-haiku-4-5", {})).toBe(0);
    expect(calcCost("claude-haiku-4-5", undefined)).toBe(0);
  });
});
