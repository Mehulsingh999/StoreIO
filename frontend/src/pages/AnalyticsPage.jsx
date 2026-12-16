// src/pages/AnalyticsPage.jsx
// Forecast accuracy + reorder list, stock alerts, ask your data, weekly review.
// Every number shown comes from the backend; the AI parts show their SQL / number check.
import { useEffect, useState } from "react";
import { ChartLine as ChartIcon, TriangleAlert as AlertTriangle, FileText } from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, ReferenceLine,
} from "recharts";
import ChatMarkdown from "../design/ChatMarkdown";
import { api } from "../api";
import { useApp } from "../contexts/AppContext";
import { Card, Button, Pill, Empty, SectionTitle, StatTile, Input } from "../design/components";

const pct = (x) => (x == null ? "—" : `${(x * 100).toFixed(1)}%`);
const cell = { padding: "7px 8px", borderBottom: "1px solid var(--hairline)", fontSize: 13 };
const head = { ...cell, color: "var(--muted)", fontWeight: 600, fontSize: 12, textAlign: "left" };
const tooltipStyle = { background: "var(--surface)", border: "1px solid var(--hairline)", fontSize: 12, borderRadius: 8 };
const axisProps = { fontSize: 11, stroke: "var(--muted)" };

function Table({ cols, rows }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{cols.map((c) => <th key={c.key} style={{ ...head, textAlign: c.num ? "right" : "left" }}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{cols.map((c) => (
              <td key={c.key} className={c.num ? "si-mono" : ""} style={{ ...cell, textAlign: c.num ? "right" : "left" }}>
                {c.render ? c.render(r) : r[c.key] ?? "—"}
              </td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Forecast({ outletId }) {
  const [data, setData] = useState(null);
  useEffect(() => { setData(null); api.getForecast(outletId).then(setData); }, [outletId]);
  if (!data) return <Card style={{ marginBottom: 18 }}>Loading forecast…</Card>;
  if (data.error) return <Card style={{ marginBottom: 18 }}>Error: {data.error}</Card>;
  if (data.empty) return <Card style={{ marginBottom: 18 }}><Empty icon={ChartIcon} title="No sales history" message={data.message} /></Card>;
  const s = data.scores;
  const gain = s.last_week.wape ? (s.last_week.wape - s.weekday.wape) / s.last_week.wape : null;
  const methodChart = [
    { method: "Same day\nlast week", wape: s.last_week.wape, best: false },
    { method: "28-day\naverage", wape: s.avg_28.wape, best: false },
    { method: "StoreIO", wape: s.weekday.wape, best: true },
  ];
  const topReorder = data.reorder.slice(0, 8).map((r) => ({ name: `${r.sku} · ${r.outlet.replace(" (demo)", "")}`, order_qty: r.order_qty }));
  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionTitle right={<Pill tone="neutral">last {data.horizon_days} days hidden · {data.series_tested} products tested</Pill>}>
        Demand forecast — measured before trusted
      </SectionTitle>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 14 }}>
        <StatTile label="Same day last week (error)" value={pct(s.last_week.wape)} />
        <StatTile label="28-day average (error)" value={pct(s.avg_28.wape)} />
        <StatTile label="StoreIO forecast (error)" value={pct(s.weekday.wape)} tone="money" />
      </div>
      <ResponsiveContainer width="100%" height={140}>
        <BarChart data={methodChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--hairline)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="method" {...axisProps} />
          <YAxis {...axisProps} tickFormatter={(v) => `${Math.round(v * 100)}%`} width={40} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${(v * 100).toFixed(1)}%`, "Error (WAPE)"]} />
          <Bar dataKey="wape" radius={[4, 4, 0, 0]} maxBarSize={56}>
            {methodChart.map((d, i) => <Cell key={i} fill={d.best ? "var(--money)" : "var(--muted)"} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <div style={{ color: "var(--muted)", fontSize: 13, margin: "14px 0" }}>
        Error = total units missed ÷ total units sold over the hidden days.
        {gain != null && ` StoreIO's forecast misses ${Math.round(gain * 100)}% fewer units than "same day last week".`}
      </div>
      <SectionTitle>Reorder list (next {data.lead} days to delivery + {data.review} until the next order, {Math.round(data.service * 100)}% service level)</SectionTitle>
      {topReorder.length > 0 && (
        <ResponsiveContainer width="100%" height={Math.max(120, topReorder.length * 28)}>
          <BarChart data={topReorder} layout="vertical" margin={{ top: 4, right: 20, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--hairline)" strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" {...axisProps} />
            <YAxis type="category" dataKey="name" {...axisProps} width={150} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v) => [v, "Order qty"]} />
            <Bar dataKey="order_qty" fill="var(--ai)" radius={[0, 4, 4, 0]} maxBarSize={16} />
          </BarChart>
        </ResponsiveContainer>
      )}
      <Table rows={data.reorder.slice(0, 15)} cols={[
        { key: "outlet", label: "Store" }, { key: "product", label: "Product" },
        { key: "on_hand", label: "On hand", num: true },
        { key: "forecast_units", label: "Forecast", num: true },
        { key: "safety_stock", label: "Safety stock", num: true },
        { key: "order_qty", label: "Order", num: true, render: (r) => <b>{r.order_qty}</b> },
      ]} />
    </Card>
  );
}

function Alerts({ outletId }) {
  const [data, setData] = useState(null);
  useEffect(() => { setData(null); api.getAnalyticsAlerts(outletId).then(setData); }, [outletId]);
  if (!data) return <Card style={{ marginBottom: 18 }}>Loading alerts…</Card>;
  if (data.error) return <Card style={{ marginBottom: 18 }}>Error: {data.error}</Card>;
  const tone = { stockout_risk: "risk", low_stock: "waiting", overstock: "neutral" };
  const toneColor = { risk: "var(--risk)", waiting: "var(--waiting)", neutral: "var(--muted)" };
  const statusLabel = { stockout_risk: "Stockout risk", low_stock: "Low stock", overstock: "Overstock" };
  const counts = Object.entries(data.counts || {})
    .filter(([, n]) => n > 0)
    .map(([status, n]) => ({ status, label: statusLabel[status] || status, n }));
  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionTitle right={<span style={{ fontSize: 12, color: "var(--muted)" }}>{data.checked} items checked · lead time {data.lead} days</span>}>
        Stock alerts
      </SectionTitle>
      {data.alerts.length === 0 ? <Empty icon={AlertTriangle} message="Nothing at risk right now." /> : (
        <>
          <ResponsiveContainer width="100%" height={120}>
            <BarChart data={counts} layout="vertical" margin={{ top: 4, right: 20, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--hairline)" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" allowDecimals={false} {...axisProps} />
              <YAxis type="category" dataKey="label" {...axisProps} width={100} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [v, "Items"]} />
              <Bar dataKey="n" radius={[0, 4, 4, 0]} maxBarSize={22}>
                {counts.map((d) => <Cell key={d.status} fill={toneColor[tone[d.status] || "neutral"]} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <Table rows={data.alerts.slice(0, 20)} cols={[
          { key: "status", label: "Status", render: (r) => <Pill tone={tone[r.status] || "neutral"}>{r.status.replace("_", " ")}</Pill> },
          { key: "outlet", label: "Store" }, { key: "product", label: "Product" },
          { key: "on_hand", label: "On hand", num: true },
          { key: "avg_daily", label: "Sells / day", num: true },
          { key: "days_cover", label: "Days left", num: true },
          { key: "method", label: "How" },
        ]} />
        </>
      )}
    </Card>
  );
}

function Ask() {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState(null);
  const go = async () => {
    if (!q.trim()) return;
    setBusy(true); setOut(null);
    try { setOut(await api.askAnalytics(q)); } finally { setBusy(false); }
  };
  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionTitle>Ask your data</SectionTitle>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()}
          placeholder="e.g. Which store sold the most in the last 30 days?" style={{ flex: 1 }} />
        <Button onClick={go} disabled={busy}>{busy ? "Thinking…" : "Ask"}</Button>
      </div>
      {out?.error && <div style={{ color: "var(--risk)" }}>{out.error}</div>}
      {out && !out.error && (
        <div>
          <div style={{ fontSize: 15, marginBottom: 10 }}>{out.answer}</div>
          {out.sql && <pre className="si-mono" style={{ background: "var(--surface-2, var(--surface))", padding: 10, borderRadius: 8, fontSize: 12, whiteSpace: "pre-wrap" }}>{out.sql}</pre>}
          {out.result?.rows?.length > 0 && (
            <Table rows={out.result.rows.slice(0, 20).map((r) => Object.fromEntries(out.result.columns.map((c, i) => [c, r[i]])))}
              cols={out.result.columns.map((c) => ({ key: c, label: c }))} />
          )}
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
            Read-only: the query ran on a copy of the database that can't be changed. {out.queries?.length || 0} exploratory queries.
          </div>
        </div>
      )}
    </Card>
  );
}

function Review({ outletId }) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState(null);
  const go = async () => {
    setBusy(true); setOut(null);
    try { setOut(await api.getWeeklyReview(outletId)); } finally { setBusy(false); }
  };
  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionTitle right={<Button size="sm" onClick={go} disabled={busy}>{busy ? "Writing…" : "Write this week's review"}</Button>}>
        Weekly business review
      </SectionTitle>
      {!out && !busy && <Empty icon={FileText} message="Every number in the review is checked against the computed facts before it's shown." />}
      {out?.error && <div style={{ color: "var(--risk)" }}>{out.error}</div>}
      {out?.empty && <div>{out.message}</div>}
      {out?.review && (
        <div>
          <Pill tone={out.check.untraceable.length ? "risk" : "money"}>
            Number check: {out.check.traceable}/{out.check.numbers} match computed facts{out.retried ? " (after one rewrite)" : ""}
          </Pill>
          {out.facts?.stores?.length > 0 && (
            <ResponsiveContainer width="100%" height={Math.max(100, out.facts.stores.length * 34)}>
              <BarChart data={out.facts.stores.map((s) => ({ name: s.store.replace(" (demo)", ""), change: s.units_change_pct }))}
                layout="vertical" margin={{ top: 14, right: 30, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--hairline)" strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" {...axisProps} tickFormatter={(v) => `${v}%`} />
                <YAxis type="category" dataKey="name" {...axisProps} width={150} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v}%`, "Units vs. prior week"]} />
                <ReferenceLine x={0} stroke="var(--hairline)" />
                <Bar dataKey="change" radius={4} maxBarSize={18}>
                  {out.facts.stores.map((s, i) => <Cell key={i} fill={s.units_change_pct >= 0 ? "var(--money)" : "var(--risk)"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
          <div style={{ marginTop: 12, fontSize: 14, lineHeight: 1.55 }}><ChatMarkdown content={out.review} /></div>
          <details style={{ marginTop: 10, fontSize: 12 }}>
            <summary style={{ cursor: "pointer", color: "var(--muted)" }}>Facts behind this review</summary>
            <pre className="si-mono" style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(out.facts, null, 2)}</pre>
          </details>
        </div>
      )}
    </Card>
  );
}

export default function AnalyticsPage() {
  const { selectedOutlet } = useApp();
  const [overview, setOverview] = useState(null);
  useEffect(() => { api.getAnalyticsOverview(selectedOutlet).then(setOverview); }, [selectedOutlet]);
  return (
    <div>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 28, marginBottom: 4 }}>Analytics</div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 20 }}>
        {overview?.first_day
          ? `Sales history ${overview.first_day} to ${overview.last_day} · ${overview.series} store-products · ${overview.has_prices ? "with prices" : "units only (no prices)"}`
          : "No sales history yet — import sales or load demo data."}
      </div>
      <Forecast outletId={selectedOutlet} />
      <Alerts outletId={selectedOutlet} />
      <Ask />
      <Review outletId={selectedOutlet} />
    </div>
  );
}
