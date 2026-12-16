// backend/analytics/review.js
// Weekly business review: code computes the facts, Claude writes the summary, code checks that
// every number in the summary is one of the facts. Pure functions only.

const pct = (a, b) => (b ? Math.round((1000 * (a - b)) / b) / 10 : null);

// daily: [{ outlet, product, sale_date, qty, revenue }] — names already resolved.
function weeklyFacts(daily, alerts = []) {
  if (!daily.length) return null;
  const end = daily.reduce((m, r) => (r.sale_date > m ? r.sale_date : m), daily[0].sale_date);
  const shift = (n) => {
    const d = new Date(end + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };
  const wkStart = shift(6), prevStart = shift(13), prevEnd = shift(7);
  const wk = daily.filter((r) => r.sale_date >= wkStart);
  const prev = daily.filter((r) => r.sale_date >= prevStart && r.sale_date <= prevEnd);
  const sum = (rows, f) => rows.reduce((a, r) => a + (Number(r[f]) || 0), 0);
  const hasRevenue = daily.some((r) => r.revenue > 0);

  const outlets = [...new Set(daily.map((r) => r.outlet))].sort();
  const stores = outlets.map((o) => {
    const a = wk.filter((r) => r.outlet === o), b = prev.filter((r) => r.outlet === o);
    const s = { store: o, units: Math.round(sum(a, "qty")), units_change_pct: pct(sum(a, "qty"), sum(b, "qty")) };
    if (hasRevenue) Object.assign(s, { revenue: Math.round(sum(a, "revenue")), revenue_change_pct: pct(sum(a, "revenue"), sum(b, "revenue")) });
    return s;
  });

  const byKey = (rows) => rows.reduce((m, r) => {
    const k = `${r.outlet}|${r.product}`;
    m.set(k, (m.get(k) || 0) + (Number(r.qty) || 0));
    return m;
  }, new Map());
  const cur = byKey(wk), old = byKey(prev);
  const deltas = [...new Set([...cur.keys(), ...old.keys()])]
    .map((k) => ({ k, d: (cur.get(k) || 0) - (old.get(k) || 0) }))
    .sort((x, y) => x.d - y.d);
  const mover = ({ k, d }) => ({ store: k.split("|")[0], product: k.split("|")[1], units_change: Math.round(d) });

  const facts = {
    week: `${wkStart} to ${end}`,
    total_units: Math.round(sum(wk, "qty")),
    total_units_change_pct: pct(sum(wk, "qty"), sum(prev, "qty")),
    stores,
    biggest_risers: deltas.slice(-3).reverse().filter((x) => x.d > 0).map(mover),
    biggest_fallers: deltas.slice(0, 3).filter((x) => x.d < 0).map(mover),
  };
  if (hasRevenue) {
    facts.total_revenue = Math.round(sum(wk, "revenue"));
    facts.total_revenue_change_pct = pct(sum(wk, "revenue"), sum(prev, "revenue"));
  }
  const risky = alerts.filter((a) => a.status !== "ok");
  if (alerts.length) {
    facts.stockout_risk_items = risky.filter((a) => a.status === "stockout_risk").length;
    facts.overstock_items = risky.filter((a) => a.status === "overstock").length;
    facts.top_risks = risky.sort((a, b) => (a.days_cover ?? 1e9) - (b.days_cover ?? 1e9)).slice(0, 5)
      .map((a) => ({ store: a.outlet, product: a.product, status: a.status, days_cover: a.days_cover, on_hand: a.on_hand }));
  }
  return facts;
}

// ── Number check ─────────────────────────────────────────────────────────────
const NUM = /(?<![A-Za-z0-9.])-?\$?\d[\d,]*\.?\d*(?:[kKmM](?![a-z]))?%?/g;
const SCALE = { k: 1e3, m: 1e6 };

// [value, tolerance] per number as written; "42k" covers 41,500-42,500, "1.21M" 1,205,000-1,215,000.
function parseNumbers(text) {
  const out = [];
  for (const m of String(text).match(NUM) || []) {
    let s = m.replace(/[$,]/g, "").replace(/%$/, "").replace(/\.$/, "");
    const last = s.slice(-1).toLowerCase();
    const mult = SCALE[last] || 1;
    if (mult > 1) s = s.slice(0, -1);
    const v = Number(s);
    if (!Number.isFinite(v)) continue;
    const decimals = s.includes(".") ? s.split(".")[1].length : 0;
    out.push([v * mult, mult > 1 ? 0.5 * 10 ** -decimals * mult : 0.051]);
  }
  return out;
}

function allowedNumbers(facts) {
  const vals = new Set();
  const walk = (x) => {
    if (x == null) return;
    if (Array.isArray(x)) return x.forEach(walk);
    if (typeof x === "object") return Object.values(x).forEach(walk);
    if (typeof x === "number") {
      for (const v of [x, Math.abs(x)]) {
        vals.add(v); vals.add(Math.round(v)); vals.add(Math.round(v * 10) / 10);
      }
    } else if (typeof x === "string") {
      for (const [v] of parseNumbers(x)) { vals.add(v); vals.add(Math.abs(v)); }
    }
  };
  walk(facts);
  return [...vals];
}

function checkNumbers(text, facts) {
  const allowed = allowedNumbers(facts);
  const claims = parseNumbers(text).filter(([n]) => !(Number.isInteger(n) && n >= 0 && n <= 5));
  const bad = claims.filter(([n, tol]) => !allowed.some((a) => Math.abs(n - a) <= tol)).map(([n]) => n);
  return { numbers: claims.length, traceable: claims.length - bad.length, untraceable: bad };
}

const REVIEW_SYSTEM = `You write StoreIO's weekly business review for a store owner. Use ONLY the facts in
the JSON. Every number you write must appear in the facts (you may round to whole numbers or one
decimal, or abbreviate like 1.2M or 268k). Describe what changed, never why: no causes, no
"successful", "drives", "isn't working". Units, not dollars, when there is no revenue.
Structure, under 180 words, plain markdown:
1. The week in one sentence.
2. Store by store: one line each.
3. Watch list: biggest fallers and risers, and stock risks if present.
4. Three actions, each phrased as something to check ("Check why X fell at Y"), each tied to a fact.`;

module.exports = { weeklyFacts, parseNumbers, checkNumbers, REVIEW_SYSTEM };
