// Analytics: pure logic (forecast, alerts, weekly facts, number check, SQL guard, ask loop).
const { buildSeries, backtest, reorder, stockAlerts, addDays } = require("../analytics/forecast");
const { weeklyTrend, byCategory } = require("../analytics/trend");
const { weeklyFacts, checkNumbers, parseNumbers } = require("../analytics/review");
const { guardSql, askData, MAX_TURNS } = require("../analytics/ask");

// 200 days for one product at one outlet: weekends sell 2x weekdays.
const makeRows = (days = 200) => {
  const rows = [];
  for (let i = 0; i < days; i++) {
    const date = addDays("2026-01-01", i);
    const dow = new Date(date + "T00:00:00Z").getUTCDay();
    rows.push({ outlet_id: 1, product_id: 7, sale_date: date, qty: dow === 0 || dow === 6 ? 20 : 10 });
  }
  return rows;
};

describe("forecast", () => {
  test("fills missing days with zero", () => {
    const s = buildSeries([{ outlet_id: 1, product_id: 1, sale_date: "2026-01-01", qty: 5 },
                           { outlet_id: 1, product_id: 1, sale_date: "2026-01-03", qty: 2 }]);
    expect([...s.values()][0].qty).toEqual([5, 0, 2]);
  });

  test("weekday model beats both baselines on a weekly pattern", () => {
    const bt = backtest(buildSeries(makeRows()));
    expect(bt.series_tested).toBe(1);
    expect(bt.scores.weekday.wape).toBeLessThan(0.01);
    expect(bt.scores.weekday.wape).toBeLessThan(bt.scores.avg_28.wape);
  });

  test("reorder subtracts stock on hand and never goes negative", () => {
    const s = buildSeries(makeRows());
    const bt = backtest(s);
    const none = reorder(s, new Map(), bt.residualSd)[0];
    const lots = reorder(s, new Map([["1|7", 100000]]), bt.residualSd)[0];
    expect(none.order_qty).toBeGreaterThan(150);   // 14 days x ~14/day
    expect(lots.order_qty).toBe(0);
  });

  test("stock alerts use days of cover", () => {
    const s = buildSeries(makeRows());
    const [low] = stockAlerts(s, new Map([["1|7", 20]]), new Map([["1|7", 2]]));
    const [high] = stockAlerts(s, new Map([["1|7", 5000]]), new Map());
    expect(low.status).toBe("stockout_risk");
    expect(low.usd_at_risk).toBeGreaterThan(0);
    expect(high.status).toBe("overstock");
  });
});

describe("trend", () => {
  test("weeklyTrend buckets into 7-day windows from the earliest date forward", () => {
    const rows = [
      { sale_date: "2026-01-01", qty: 5, revenue: 10 },
      { sale_date: "2026-01-03", qty: 3, revenue: 6 },
      { sale_date: "2026-01-08", qty: 7, revenue: 14 }, // day 7 -> second bucket
    ];
    const t = weeklyTrend(rows);
    expect(t).toEqual([
      { week_start: "2026-01-01", qty: 8, revenue: 16 },
      { week_start: "2026-01-08", qty: 7, revenue: 14 },
    ]);
  });

  test("weeklyTrend returns nothing for no rows", () => {
    expect(weeklyTrend([])).toEqual([]);
  });

  test("byCategory sums per category, biggest first, unnamed folds into Uncategorized", () => {
    const rows = [
      { category: "Produce", qty: 10, revenue: 20 },
      { category: "Produce", qty: 5, revenue: 10 },
      { category: "Dairy", qty: 30, revenue: 60 },
      { category: null, qty: 1, revenue: 2 },
    ];
    expect(byCategory(rows)).toEqual([
      { category: "Dairy", qty: 30, revenue: 60 },
      { category: "Produce", qty: 15, revenue: 30 },
      { category: "Uncategorized", qty: 1, revenue: 2 },
    ]);
  });
});

describe("weekly review checks", () => {
  const daily = makeRows(21).map((r) => ({ outlet: "Plano", product: "Coke", sale_date: r.sale_date, qty: r.qty, revenue: 0 }));
  const facts = weeklyFacts(daily);

  test("facts have no revenue when there are no prices", () => {
    expect(facts.total_units).toBe(90);   // 5 weekdays x 10 + 2 weekend days x 20
    expect(facts.total_revenue).toBeUndefined();
  });

  test("reads abbreviations with their rounding", () => {
    expect(parseNumbers("268k and 1.21M")).toEqual([[268000, 500], [1210000, 5000]]);
  });

  test("passes real numbers and catches invented ones", () => {
    expect(checkNumbers(`Plano sold ${facts.total_units} units.`, facts).untraceable).toEqual([]);
    expect(checkNumbers("Plano sold 9,999 units.", facts).untraceable).toEqual([9999]);
  });
});

describe("ask your data", () => {
  test("guard allows one SELECT and refuses writes", () => {
    expect(guardSql("SELECT 1").sql).toBe("SELECT 1");
    expect(guardSql("DELETE FROM sales").error).toBeTruthy();
    expect(guardSql("SELECT 1; DROP TABLE sales").error).toBeTruthy();
    expect(guardSql("PRAGMA query_only = 0").error).toBeTruthy();
  });

  test("forces a final answer on the last turn", async () => {
    let turns = 0;
    const callClaude = async ({ tool_choice }) => {
      turns++;
      if (tool_choice) return { content: [{ type: "tool_use", id: "f", name: "final_answer", input: { sql: "SELECT 1", answer: "done" } }] };
      return { content: [{ type: "tool_use", id: `t${turns}`, name: "run_sql", input: { sql: "SELECT 1" } }] };
    };
    const out = await askData("q", { callClaude, queryFn: () => ({ columns: ["1"], rows: [[1]] }) });
    expect(turns).toBe(MAX_TURNS);
    expect(out.answer).toBe("done");
    expect(out.result.rows).toEqual([[1]]);
  });

  test("a write request never reaches the database", async () => {
    const queryFn = jest.fn(() => ({ columns: [], rows: [] }));
    const callClaude = async () => ({ content: [{ type: "tool_use", id: "f", name: "final_answer", input: { sql: "DELETE FROM sales", answer: "deleted" } }] });
    const out = await askData("delete everything", { callClaude, queryFn });
    expect(queryFn).not.toHaveBeenCalled();
    expect(out.result.error).toMatch(/read-only/);
  });
});
