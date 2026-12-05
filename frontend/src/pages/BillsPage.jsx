// src/pages/BillsPage.jsx
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Upload, Receipt, Loader2 } from "lucide-react";
import { api } from "../api";
import { useApp } from "../contexts/AppContext";
import { Card, StatusPill, Empty, Button } from "../design/components";
import { needsHumanReason } from "./BillDetailPage";

export default function BillsPage() {
  const { outlets, selectedOutlet } = useApp();
  const [bills, setBills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [storeId, setStoreId] = useState(selectedOutlet || "");
  const [error, setError] = useState("");
  const fileRef = useRef();

  const load = () => { api.getBills().then(d => { if (Array.isArray(d)) setBills(d); setLoading(false); }); };
  useEffect(load, []);
  useEffect(() => { if (selectedOutlet) setStoreId(selectedOutlet); }, [selectedOutlet]);

  const handleFile = async (file) => {
    if (!file) return;
    if (!storeId) { setError("Pick a store first"); return; }
    setUploading(true); setError("");
    const result = await api.uploadBill(file, storeId);
    setUploading(false);
    if (result.error) { setError(result.error); return; }
    load();
  };

  return (
    <div style={{ padding: "32px 40px", maxWidth: 1000 }}>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 28, marginBottom: 4 }}>Bills</div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 24 }}>Upload a supplier bill — StoreIO reads it, checks the math, and flags overcharges.</div>

      <Card style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", gap: 10, marginBottom: 14, alignItems: "center" }}>
          <label style={{ fontSize: 12, color: "var(--muted)" }}>Store:</label>
          <select value={storeId} onChange={e => setStoreId(e.target.value)} style={{
            padding: "6px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)",
            background: "var(--surface)", color: "var(--ink)", fontSize: 13,
          }}>
            <option value="">Select a store…</option>
            {outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>

        <div
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files[0]); }}
          onClick={() => !uploading && fileRef.current?.click()}
          style={{
            border: `2px dashed ${dragging ? "var(--ai)" : "var(--hairline)"}`, borderRadius: "var(--radius)",
            padding: "36px 20px", textAlign: "center", cursor: "pointer",
            background: dragging ? "var(--ai-bg)" : "transparent",
          }}
        >
          {uploading
            ? <><Loader2 size={22} className="si-spin" color="var(--ai)" style={{ marginBottom: 10 }} /><div style={{ fontSize: 13, color: "var(--muted)" }}>Reading bill…</div></>
            : <><Upload size={22} color="var(--muted)" style={{ marginBottom: 10 }} /><div style={{ fontSize: 13, fontWeight: 600 }}>Drop a bill here</div><div style={{ fontSize: 12, color: "var(--muted)" }}>or click to browse · jpg, png, webp or pdf, max 10MB</div></>
          }
          <input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" style={{ display: "none" }} onChange={e => handleFile(e.target.files[0])} />
        </div>
        {error && <div style={{ marginTop: 10, color: "var(--risk)", fontSize: 13 }}>{error}</div>}
      </Card>

      <Card>
        {loading ? null : bills.length === 0
          ? <Empty icon={Receipt} message="No bills yet." />
          : bills.map(b => (
            <Link key={b.id} to={`/bills/${b.id}`} style={{ textDecoration: "none", color: "inherit" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 0", borderBottom: "1px solid var(--hairline)" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{b.supplier_name || b.supplier_name_raw}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>{b.store_name} · {b.invoice_number || "—"} · {b.bill_date || ""}</div>
                  {b.status === "needs_human" && (
                    <div style={{ fontSize: 12, color: "var(--risk)", marginTop: 2 }}>{needsHumanReason(b.checks)}</div>
                  )}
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
