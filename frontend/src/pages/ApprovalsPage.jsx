// src/pages/ApprovalsPage.jsx
import { useEffect, useState } from "react";
import { Check, X, Mail, Copy, ExternalLink, Package, Truck, Receipt, Banknote, AlertTriangle } from "lucide-react";
import { api } from "../api";
import { useApp } from "../contexts/AppContext";
import { Card, Pill, Empty, Button, SectionTitle } from "../design/components";

const TYPE_META = {
  order:          { label: "Purchase order", Icon: Package },
  transfer:       { label: "Stock transfer", Icon: Truck },
  adjustment:     { label: "Stock adjustment", Icon: AlertTriangle },
  receive_bill:   { label: "Receive bill", Icon: Receipt },
  credit_request: { label: "Credit request", Icon: Banknote },
};

// A dollar figure for every approval type — order/credit/receive already
// carry a total; transfer and adjustment only carry a unit price, so the $
// shown is qty (or |delta|) × unit_price.
const impactFor = (a) => {
  const p = a.payload || {};
  if (p.total_overcharge != null) return p.total_overcharge;
  if (p.total != null) return p.total;
  if (a.type === "transfer" && p.unit_price != null) return p.qty * p.unit_price;
  if (a.type === "adjustment" && p.unit_price != null) return Math.abs(p.delta) * p.unit_price;
  return null;
};

// Every approval type's payload names products/stores a bit differently —
// this normalizes them into one line each so the card always shows what's
// involved, not just the free-text reason.
const describeApproval = (a, outletById) => {
  const p = a.payload || {};
  const storeName = (id) => outletById[id]?.name;

  if (a.type === "order") {
    const lines = p.lines || [];
    const product = lines.length === 1 ? lines[0].product_name || lines[0].sku : `${lines.length} items`;
    return { product, store: p.store || storeName(p.store_id) };
  }
  if (a.type === "transfer") {
    return { product: p.product_name || p.sku, store: `${p.from_store} → ${p.to_store}` };
  }
  if (a.type === "adjustment") {
    return { product: p.product_name || p.sku, store: p.store };
  }
  if (a.type === "receive_bill") {
    const lines = p.lines || [];
    const product = lines.length === 1 ? lines[0].description : `${lines.length} line items`;
    return { product: `${p.supplier_name ? p.supplier_name + " — " : ""}${product}`, store: storeName(p.store_id) };
  }
  if (a.type === "credit_request") {
    const lines = p.lines || [];
    const product = lines.length === 1 ? lines[0].description : `${lines.length} overcharged line${lines.length === 1 ? "" : "s"}`;
    return { product: `${p.supplier_name ? p.supplier_name + " — " : ""}${product}`, store: storeName(p.store_id) };
  }
  return { product: null, store: null };
};

function CreditEmailPanel({ approval }) {
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    const d = await api.getCreditEmail(approval.id);
    setDraft(d);
    setLoading(false);
  };

  const body = draft?.winner ? draft.drafts[draft.winner] : null;
  const mailto = () => {
    const subject = encodeURIComponent(`Credit request — Invoice ${approval.payload.invoice_number}`);
    const text = encodeURIComponent(body || "");
    window.open(`mailto:${approval.payload.supplier_email || ""}?subject=${subject}&body=${text}`);
  };

  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--hairline)" }}>
      {!draft && (
        <Button variant="subtle" size="sm" onClick={load} disabled={loading}>
          <Mail size={13} /> {loading ? "Drafting…" : "Draft credit email"}
        </Button>
      )}
      {draft && draft.flipped && (
        <div style={{ fontSize: 12, color: "var(--waiting)", marginBottom: 8 }}>
          The judge's pick flipped with display order — review both drafts yourself:
        </div>
      )}
      {draft && !draft.winner && !draft.flipped && (
        <div style={{ fontSize: 12, color: "var(--risk)", marginBottom: 8 }}>Neither draft passed the fact-check — write this one by hand.</div>
      )}
      {draft && !draft.winner
        ? ["A", "B"].map(k => (
          <div key={k} style={{ background: "var(--surface-2)", borderRadius: "var(--radius-sm)", padding: 10, fontSize: 12, whiteSpace: "pre-wrap", marginBottom: 8, fontFamily: "var(--font-mono)" }}>
            {draft.drafts[k]}
            <div style={{ marginTop: 6 }}>
              <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(draft.drafts[k])}><Copy size={12} /> Copy</Button>
            </div>
          </div>
        ))
        : body && (
          <div style={{ background: "var(--surface-2)", borderRadius: "var(--radius-sm)", padding: 10, fontSize: 12, whiteSpace: "pre-wrap", fontFamily: "var(--font-mono)", marginBottom: 8 }}>
            {body}
          </div>
        )
      }
      {body && (
        <div style={{ display: "flex", gap: 8 }}>
          <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(body)}><Copy size={12} /> Copy</Button>
          <Button size="sm" variant="ghost" onClick={mailto}><ExternalLink size={12} /> Open in email app</Button>
        </div>
      )}
    </div>
  );
}

export default function ApprovalsPage() {
  const { outlets } = useApp();
  const outletById = Object.fromEntries((outlets || []).map(o => [o.id, o]));
  const [approvals, setApprovals] = useState([]);
  const [filter, setFilter] = useState("pending");
  const [loading, setLoading] = useState(true);

  const load = () => { api.getApprovals(filter === "all" ? undefined : filter).then(d => { if (Array.isArray(d)) setApprovals(d); setLoading(false); }); };
  useEffect(load, [filter]);

  const decide = async (id, action) => {
    await (action === "approve" ? api.approveApproval(id) : api.rejectApproval(id));
    load();
  };

  return (
    <div style={{ padding: "32px 40px", maxWidth: 900 }}>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 28, marginBottom: 4 }}>Approvals</div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 20 }}>Everything StoreIO proposed but didn't act on — your call.</div>

      <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
        {["pending", "approved", "rejected", "all"].map(f => (
          <button key={f} onClick={() => setFilter(f)} style={{
            padding: "5px 14px", borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: "pointer",
            border: `1px solid ${filter === f ? "var(--ink)" : "var(--hairline)"}`,
            background: filter === f ? "var(--ink)" : "transparent", color: filter === f ? "var(--surface)" : "var(--ink-soft)",
          }}>{f}</button>
        ))}
      </div>

      {loading ? null : approvals.length === 0
        ? <Empty icon={Check} title="All clear" message={`No ${filter === "all" ? "" : filter} approvals.`} />
        : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {approvals.map(a => {
              const meta = TYPE_META[a.type] || { label: a.type, Icon: Package };
              const impact = impactFor(a);
              const { product, store } = describeApproval(a, outletById);
              return (
                <Card key={a.id} className="si-fade-in">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                    <div style={{ display: "flex", gap: 10 }}>
                      <div style={{ width: 32, height: 32, borderRadius: 9, background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                        <meta.Icon size={15} />
                      </div>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700 }}>{meta.label}</div>
                        {(product || store) && (
                          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 1 }}>
                            {product}{product && store ? " · " : ""}{store}
                          </div>
                        )}
                        <div style={{ fontSize: 13, color: "var(--ink-soft)", marginTop: 2 }}>{a.reason}</div>
                        {a.payload.needsReview && <Pill tone="risk" style={{ marginTop: 6 }}>flagged for review</Pill>}
                      </div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      {impact != null && <div className="si-mono" style={{ fontSize: 16, fontWeight: 700, color: a.type === "credit_request" ? "var(--risk)" : "var(--ink)" }}>${Number(impact).toFixed(2)}</div>}
                      {a.status === "pending" ? (
                        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                          <Button size="sm" variant="money" onClick={() => decide(a.id, "approve")}><Check size={12} /> Approve</Button>
                          <Button size="sm" variant="risk" onClick={() => decide(a.id, "reject")}><X size={12} /> Reject</Button>
                        </div>
                      ) : <Pill tone={a.status === "approved" ? "money" : "neutral"} style={{ marginTop: 8 }}>{a.status}</Pill>}
                    </div>
                  </div>
                  {a.type === "credit_request" && a.status === "pending" && <CreditEmailPanel approval={a} />}
                </Card>
              );
            })}
          </div>
        )
      }
    </div>
  );
}
