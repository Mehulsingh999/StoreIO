// src/pages/BillDetailPage.jsx
import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ArrowLeft, Check, X, AlertTriangle } from "lucide-react";
import { api } from "../api";
import { Card, StatusPill, Pill, SectionTitle } from "../design/components";

const CheckRow = ({ label, pass, notVerified, note }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0" }}>
    {pass === true ? <Check size={15} color="var(--money)" />
      : pass === false ? <X size={15} color="var(--risk)" />
        : <AlertTriangle size={15} color="var(--waiting)" />}
    <div style={{ fontSize: 13, flex: 1 }}>{label}</div>
    <div style={{ fontSize: 12, color: "var(--muted)" }}>{notVerified ? "not verified" : note}</div>
  </div>
);

// One line explaining why a bill landed on "needs_human", built from the
// same math/OCR check results the Checks card below renders in detail.
export const needsHumanReason = (checks) => {
  if (!checks) return "A check failed and couldn't be resolved automatically.";
  const reasons = [];
  if (checks.math?.pass === false) reasons.push("the math didn't check out");
  if (checks.ocr?.pass === false) {
    const n = checks.ocr.mismatches?.length ?? 0;
    reasons.push(n ? `OCR couldn't verify ${n} row${n === 1 ? "" : "s"}` : "OCR couldn't verify some rows");
  }
  if (!reasons.length) return "A check failed and couldn't be resolved automatically.";
  const joined = reasons.join(" and ");
  return joined[0].toUpperCase() + joined.slice(1) + ".";
};

export default function BillDetailPage() {
  const { id } = useParams();
  const [bill, setBill] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);

  useEffect(() => { api.getBill(id).then(setBill); }, [id]);

  useEffect(() => {
    let url;
    api.getBillImageBlob(id).then(blob => { url = URL.createObjectURL(blob); setImageUrl(url); });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [id]);

  if (!bill) return <div style={{ padding: 40 }}>Loading…</div>;
  const checks = bill.checks || {};

  return (
    <div style={{ padding: "28px 40px", maxWidth: 1200 }}>
      <Link to="/bills" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--muted)", textDecoration: "none", marginBottom: 16 }}>
        <ArrowLeft size={14} /> Back to Bills
      </Link>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
        <div>
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 26 }}>{bill.supplier_name || bill.supplier_name_raw}</div>
          <div style={{ color: "var(--muted)", fontSize: 13 }}>{bill.store_name} · Invoice {bill.invoice_number || "—"} · {bill.bill_date}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <StatusPill status={bill.status} />
          {bill.status === "needs_human" && (
            <div style={{ fontSize: 12, color: "var(--risk)", marginTop: 6, maxWidth: 220 }}>{needsHumanReason(checks)}</div>
          )}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.3fr)", gap: 20 }}>
        <Card style={{ padding: 0, overflow: "hidden", alignSelf: "start" }}>
          {imageUrl && <img src={imageUrl} alt="Bill" style={{ width: "100%", display: "block" }} />}
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Card>
            <SectionTitle>Extracted lines</SectionTitle>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: "8px 14px", fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
              <div>Description</div><div>Qty</div><div>Unit Price</div><div>Total</div>
            </div>
            {bill.lines.map(l => (
              <div key={l.id} style={{
                display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: "8px 14px",
                padding: "8px 0", borderTop: "1px solid var(--hairline)", fontSize: 13,
                background: l.overcharge_amount > 0 ? "var(--risk-bg)" : "transparent",
              }}>
                <div>
                  {l.description}
                  {!l.product_id && <Pill tone="waiting" style={{ marginLeft: 8, fontSize: 10 }}>new product</Pill>}
                </div>
                <div className="si-mono">{l.qty}</div>
                <div className="si-mono">${l.unit_price.toFixed(2)}</div>
                <div className="si-mono" style={{ color: l.overcharge_amount > 0 ? "var(--risk)" : "inherit", fontWeight: l.overcharge_amount > 0 ? 700 : 400 }}>
                  ${l.line_total.toFixed(2)}
                  {l.overcharge_amount > 0 && <div style={{ fontSize: 11 }}>+${l.overcharge_amount.toFixed(2)} over</div>}
                </div>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 24, marginTop: 14, paddingTop: 10, borderTop: "1px solid var(--hairline)", fontSize: 13 }}>
              <div>Subtotal <span className="si-mono">${(bill.subtotal ?? 0).toFixed(2)}</span></div>
              <div>Tax <span className="si-mono">${(bill.tax ?? 0).toFixed(2)}</span></div>
              <div style={{ fontWeight: 700 }}>Total <span className="si-mono">${(bill.total ?? 0).toFixed(2)}</span></div>
            </div>
          </Card>

          <Card>
            <SectionTitle>Checks</SectionTitle>
            <CheckRow label="Math (qty × price = total, lines = subtotal, +tax = total)" pass={checks.math?.pass} note={checks.math?.pass ? "passed" : "failed"} />
            <CheckRow label="OCR row check (price on the same printed row as its item)" pass={checks.ocr?.pass} notVerified={checks.ocr?.notVerified} note={checks.ocr?.pass ? "passed" : "mismatch found"} />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--hairline)" }}>
              <span>Model used: <span className="si-mono">{bill.model_used}</span></span>
              <span>{checks.escalated ? "Escalated to the stronger model" : "No escalation needed"}</span>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
