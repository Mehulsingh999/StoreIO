// src/pages/TodayPage.jsx
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Receipt, AlertTriangle, CheckSquare, Package, Sparkles, Upload, FileSpreadsheet, Check, X } from "lucide-react";
import { api } from "../api";
import { Card, StatTile, Pill, Empty, SectionTitle, StatusPill, Button } from "../design/components";

const greeting = () => {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
};

export default function TodayPage() {
  const [today, setToday] = useState(null);
  const [approvals, setApprovals] = useState([]);
  const [insights, setInsights] = useState([]);
  const [bills, setBills] = useState([]);
  const [loading, setLoading] = useState(true);
  const user = (() => { try { return JSON.parse(localStorage.getItem("user")); } catch { return null; } })();

  const load = () => {
    Promise.all([
      api.getToday().then(setToday),
      api.getApprovals("pending").then(d => Array.isArray(d) && setApprovals(d)),
      api.getInsights().then(d => Array.isArray(d) && setInsights(d)),
      api.getBills().then(d => Array.isArray(d) && setBills(d)),
    ]).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const decide = async (id, action) => {
    await (action === "approve" ? api.approveApproval(id) : api.rejectApproval(id));
    load();
  };

  const isFirstRun = !loading && today?.billsChecked === 0;

  return (
    <div style={{ padding: "32px 40px", maxWidth: 1200 }}>
      <div style={{ marginBottom: 32 }}>
        <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 6 }}>{greeting()}, {user?.display_name || user?.username || "there"}</div>
        <div style={{ fontFamily: "var(--font-serif)", fontSize: 13, color: "var(--muted)", marginBottom: 2 }}>Money caught this month</div>
        <div className="si-mono" style={{ fontFamily: "var(--font-serif)", fontStyle: "italic", fontSize: 56, color: "var(--money)", lineHeight: 1 }}>
          ${loading ? "—" : (today?.moneyCaughtMonth ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
        </div>
      </div>

      {isFirstRun ? (
        <Card style={{ padding: 40, textAlign: "center", marginBottom: 28 }}>
          <Sparkles size={28} color="var(--ai)" style={{ marginBottom: 14 }} />
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 22, marginBottom: 8 }}>Let's get StoreIO working for you</div>
          <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 22, maxWidth: 420, marginInline: "auto" }}>
            StoreIO works next to any POS — no integration required. Start with one of these:
          </div>
          <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
            <Link to="/bills"><Button><Upload size={14} /> Upload your first supplier bill</Button></Link>
            <Link to="/settings"><Button variant="ghost"><FileSpreadsheet size={14} /> Import sales CSV from your POS</Button></Link>
          </div>
        </Card>
      ) : (
        <div style={{ display: "flex", gap: 14, marginBottom: 28, flexWrap: "wrap" }}>
          <StatTile label="Bills checked" value={today?.billsChecked ?? "—"} icon={Receipt} />
          <StatTile label="Overcharges found" value={today?.overchargesFound ?? "—"} icon={AlertTriangle} tone="risk" />
          <StatTile label="Approvals waiting" value={today?.approvalsWaiting ?? "—"} icon={CheckSquare} tone="waiting" />
          <StatTile label="Items running low" value={today?.itemsLow ?? "—"} icon={Package} tone="risk" />
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 }}>
        <Card>
          <SectionTitle right={<Link to="/approvals" style={{ fontSize: 12, color: "var(--ai)" }}>View all →</Link>}>Approvals waiting</SectionTitle>
          {approvals.length === 0
            ? <Empty icon={CheckSquare} message="Nothing waiting on you right now." />
            : approvals.slice(0, 5).map(a => (
              <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderBottom: "1px solid var(--hairline)" }}>
                <Pill tone="waiting">{a.type}</Pill>
                <div style={{ flex: 1, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.reason}</div>
                <button onClick={() => decide(a.id, "approve")} style={{ background: "var(--money-bg)", color: "var(--money)", border: "none", borderRadius: 7, padding: 6, cursor: "pointer" }}><Check size={13} /></button>
                <button onClick={() => decide(a.id, "reject")} style={{ background: "var(--risk-bg)", color: "var(--risk)", border: "none", borderRadius: 7, padding: 6, cursor: "pointer" }}><X size={13} /></button>
              </div>
            ))
          }
        </Card>

        <Card>
          <SectionTitle>Insights</SectionTitle>
          {insights.length === 0
            ? <Empty icon={Sparkles} message="No anomalies detected yet." />
            : insights.slice(0, 5).map(i => (
              <div key={i.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--hairline)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <Pill tone={i.severity === "critical" ? "risk" : "waiting"}>{i.type.replace(/_/g, " ")}</Pill>
                  {i.impact_usd > 0 && <span className="si-mono" style={{ fontSize: 12, color: "var(--risk)", fontWeight: 700 }}>${i.impact_usd.toFixed(2)}</span>}
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-soft)" }}>{i.explanation}</div>
              </div>
            ))
          }
        </Card>
      </div>

      <Card style={{ marginTop: 18 }}>
        <SectionTitle right={<Link to="/bills" style={{ fontSize: 12, color: "var(--ai)" }}>View all →</Link>}>Recent bills</SectionTitle>
        {bills.length === 0
          ? <Empty icon={Receipt} message="No bills uploaded yet." />
          : bills.slice(0, 6).map(b => (
            <Link key={b.id} to={`/bills/${b.id}`} style={{ textDecoration: "none", color: "inherit" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderBottom: "1px solid var(--hairline)" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{b.supplier_name || b.supplier_name_raw}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>{b.store_name} · {b.invoice_number}</div>
                </div>
                <div className="si-mono" style={{ fontSize: 13 }}>${(b.total ?? 0).toFixed(2)}</div>
                <StatusPill status={b.status} />
              </div>
            </Link>
          ))
        }
      </Card>
    </div>
  );
}
