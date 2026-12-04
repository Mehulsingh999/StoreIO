// backend/agents/anomalyLogic.js
// Pure detection rules — no DB, no network. Each takes already-fetched facts
// and returns a verdict; Haiku (in anomaly.js) only phrases the explanation
// from these computed facts, never decides the facts themselves.

// history: [{ price, date }], any order, any supplier+sku's price history.
const detectPriceCreep = (history, { windowDays = 90, thresholdPct = 0.10 } = {}) => {
  if (!history.length) return { creep: false };
  const sorted = [...history].sort((a, b) => new Date(a.date) - new Date(b.date));
  const cutoff = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const inWindow = sorted.filter(h => new Date(h.date).getTime() >= cutoff);
  if (inWindow.length < 2) return { creep: false };

  const fromPrice = inWindow[0].price;
  const toPrice = inWindow[inWindow.length - 1].price;
  const pctChange = (toPrice - fromPrice) / fromPrice;
  return { creep: pctChange > thresholdPct, pctChange: Number(pctChange.toFixed(4)), fromPrice, toPrice };
};

// events: [{ date }] — one per overcharge found on a bill from this supplier.
const detectRepeatedOvercharges = (events, { windowDays = 90, minCount = 2 } = {}) => {
  const cutoff = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const inWindow = events.filter(e => new Date(e.date).getTime() >= cutoff);
  return { repeated: inWindow.length >= minCount, count: inWindow.length };
};

// totalDecrease: units removed from inventory (restock_log negative deltas).
// totalSales: units actually recorded sold (the `sales` table) over the same window.
// A decrease with no matching sale record is unexplained — possible shrink.
const detectShrink = ({ totalDecrease, totalSales, thresholdUnits = 5, thresholdPct = 0.1 }) => {
  const unexplained = Math.max(0, totalDecrease - totalSales);
  const pct = totalDecrease > 0 ? unexplained / totalDecrease : 0;
  return { shrink: unexplained > 0 && (unexplained >= thresholdUnits || pct >= thresholdPct), amount: unexplained };
};

module.exports = { detectPriceCreep, detectRepeatedOvercharges, detectShrink };
