// src/pages/SuppliersPage.jsx
import { useEffect, useState } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { Truck, ArrowLeft } from "lucide-react";
import { api } from "../api";
import { Card, Empty, SectionTitle, Pill } from "../design/components";

function SupplierDetail({ supplierId, onBack }) {
  const [supplier, setSupplier] = useState(null);
  useEffect(() => { api.getSupplier(supplierId).then(setSupplier); }, [supplierId]);
  if (!supplier) return null;

  const bySku = {};
  for (const p of supplier.prices) {
    (bySku[p.sku] ||= []).push({ date: p.effective_date, price: p.agreed_price });
  }

  return (
    <div>
      <button onClick={onBack} style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", color: "var(--muted)", fontSize: 13, cursor: "pointer", marginBottom: 16 }}>
        <ArrowLeft size={14} /> Back to Suppliers
      </button>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 26, marginBottom: 4 }}>{supplier.name}</div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 20 }}>{supplier.email || "No contact on file"}</div>

      <Card style={{ marginBottom: 18 }}>
        <SectionTitle>Total overcharges caught</SectionTitle>
        <div className="si-mono" style={{ fontSize: 32, fontWeight: 700, color: supplier.total_overcharge > 0 ? "var(--risk)" : "var(--money)" }}>
          ${supplier.total_overcharge.toFixed(2)}
        </div>
      </Card>

      {Object.entries(bySku).map(([sku, history]) => (
        <Card key={sku} style={{ marginBottom: 14 }}>
          <SectionTitle>{sku} — price history</SectionTitle>
          <ResponsiveContainer width="100%" height={180}>
            <LineChart data={history}>
              <CartesianGrid stroke="var(--hairline)" strokeDasharray="3 3" />
              <XAxis dataKey="date" fontSize={11} stroke="var(--muted)" />
              <YAxis fontSize={11} stroke="var(--muted)" />
              <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--hairline)", fontSize: 12 }} />
              <Line type="monotone" dataKey="price" stroke="var(--ai)" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
      ))}

      <Card>
        <SectionTitle>Overcharges</SectionTitle>
        {supplier.overcharges.length === 0
          ? <Empty message="None caught from this supplier." />
          : supplier.overcharges.map((o, i) => (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--hairline)", fontSize: 13 }}>
              <span>Invoice {o.invoice_number}</span>
              <span className="si-mono" style={{ color: "var(--risk)", fontWeight: 700 }}>${o.total_overcharge.toFixed(2)}</span>
              <Pill tone={o.status === "approved" ? "money" : "waiting"}>{o.status}</Pill>
            </div>
          ))
        }
      </Card>
    </div>
  );
}

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState(null);

  useEffect(() => { api.getSuppliers().then(d => { if (Array.isArray(d)) setSuppliers(d); setLoading(false); }); }, []);

  return (
    <div style={{ padding: "32px 40px", maxWidth: 900 }}>
      {openId ? <SupplierDetail supplierId={openId} onBack={() => setOpenId(null)} /> : (
        <>
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 28, marginBottom: 4 }}>Suppliers</div>
          <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 20 }}>Agreed prices, price history, and overcharges caught per supplier.</div>

          <Card style={{ padding: 0, overflow: "hidden" }}>
            {loading ? null : suppliers.length === 0
              ? <div style={{ padding: 20 }}><Empty icon={Truck} message="No suppliers yet — they're created automatically from uploaded bills." /></div>
              : suppliers.map(s => (
                <div key={s.id} onClick={() => setOpenId(s.id)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: "1px solid var(--hairline)", cursor: "pointer" }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{s.name}</div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>{s.email || "No contact on file"}</div>
                  </div>
                  <div className="si-mono" style={{ fontSize: 14, fontWeight: 700, color: s.total_overcharge > 0 ? "var(--risk)" : "var(--money)" }}>
                    ${s.total_overcharge.toFixed(2)}
                  </div>
                </div>
              ))
            }
          </Card>
        </>
      )}
    </div>
  );
}
