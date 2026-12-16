// backend/analytics/trend.js
// Weekly units/revenue over time, and per-category totals, for the Analytics overview.
// Pure functions: no database access, so they're easy to test.

// rows: [{ sale_date, qty, revenue }] (one or more rows per day) -> one row per 7-day bucket,
// bucketed from the earliest date in the data forward, oldest first.
function weeklyTrend(rows) {
  if (!rows.length) return [];
  const first = rows.reduce((m, r) => (r.sale_date < m ? r.sale_date : m), rows[0].sale_date);
  const firstMs = Date.parse(first + "T00:00:00Z");
  const bucketStart = (date) => {
    const days = Math.floor((Date.parse(date + "T00:00:00Z") - firstMs) / 86400000);
    const d = new Date(firstMs);
    d.setUTCDate(d.getUTCDate() + Math.floor(days / 7) * 7);
    return d.toISOString().slice(0, 10);
  };
  const m = new Map();
  for (const r of rows) {
    const k = bucketStart(r.sale_date);
    const cur = m.get(k) || { week_start: k, qty: 0, revenue: 0 };
    cur.qty += Number(r.qty) || 0;
    cur.revenue += Number(r.revenue) || 0;
    m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => a.week_start.localeCompare(b.week_start))
    .map((w) => ({ week_start: w.week_start, qty: Math.round(w.qty), revenue: Math.round(w.revenue) }));
}

// rows: [{ category, qty, revenue }] with category already resolved by the caller -> totals per
// category, biggest first. Rows with no category fold into "Uncategorized".
function byCategory(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = r.category || "Uncategorized";
    const cur = m.get(k) || { category: k, qty: 0, revenue: 0 };
    cur.qty += Number(r.qty) || 0;
    cur.revenue += Number(r.revenue) || 0;
    m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => b.qty - a.qty)
    .map((c) => ({ category: c.category, qty: Math.round(c.qty), revenue: Math.round(c.revenue) }));
}

module.exports = { weeklyTrend, byCategory };
