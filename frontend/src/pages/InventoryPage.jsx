// src/pages/InventoryPage.jsx
import { useEffect, useMemo, useState } from "react";
import { Search, Package, X } from "lucide-react";
import { api } from "../api";
import { useApp } from "../contexts/AppContext";
import { Card, Empty, Input } from "../design/components";

function CoverBar({ days }) {
  if (days == null) return <span style={{ fontSize: 11, color: "var(--muted)" }}>no sales data</span>;
  const pct = Math.min(100, (days / 30) * 100);
  const color = days < 7 ? "var(--risk)" : days < 14 ? "var(--waiting)" : "var(--money)";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div style={{ width: 70, height: 6, borderRadius: 3, background: "var(--surface-2)", overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: color }} />
      </div>
      <span className="si-mono" style={{ fontSize: 12, color }}>{days}d</span>
    </div>
  );
}

function ProductDrawer({ product, onClose }) {
  if (!product) return null;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 30, display: "flex", justifyContent: "flex-end" }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,.3)" }} />
      <div className="si-fade-in" style={{ position: "relative", width: 360, background: "var(--surface)", height: "100vh", padding: 24, overflowY: "auto", borderLeft: "1px solid var(--hairline)" }}>
        <button onClick={onClose} style={{ position: "absolute", top: 18, right: 18, background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }}><X size={18} /></button>
        <div style={{ fontFamily: "var(--font-serif)", fontSize: 22, marginBottom: 4 }}>{product.name}</div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 20 }} className="si-mono">{product.sku || "no SKU"}</div>

        <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", marginBottom: 8 }}>This store</div>
        <Card style={{ padding: 14, marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
            <span style={{ fontSize: 13 }}>{product.outlet_name}</span>
            <span className="si-mono" style={{ fontSize: 13, fontWeight: 700 }}>{product.quantity} units</span>
          </div>
          <CoverBar days={product.daysOfCover} />
        </Card>

        <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", marginBottom: 8 }}>Pricing</div>
        <Card style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
            <span>Selling price</span><span className="si-mono">${product.price?.toFixed(2)}</span>
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function InventoryPage() {
  const { outlets, selectedOutlet } = useApp();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [storeFilter, setStoreFilter] = useState(selectedOutlet || "");
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    setLoading(true);
    api.getInventoryOverview(storeFilter || undefined).then(d => { if (Array.isArray(d)) setRows(d); setLoading(false); });
  }, [storeFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r => r.name.toLowerCase().includes(q) || r.sku?.toLowerCase().includes(q));
  }, [rows, search]);

  return (
    <div style={{ padding: "32px 40px", maxWidth: 1100 }}>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 28, marginBottom: 4 }}>Inventory</div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 20 }}>{filtered.length} products</div>

      <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
        <div style={{ position: "relative", flex: 1, maxWidth: 320 }}>
          <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--muted)" }} />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search products or SKU…" style={{ width: "100%", paddingLeft: 32 }} />
        </div>
        <select value={storeFilter} onChange={e => setStoreFilter(e.target.value)} style={{
          padding: "9px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)",
          background: "var(--surface)", color: "var(--ink)", fontSize: 13,
        }}>
          <option value="">All stores</option>
          {outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </div>

      <Card style={{ padding: 0, overflow: "hidden" }}>
        {loading ? null : filtered.length === 0
          ? <div style={{ padding: 20 }}><Empty icon={Package} message="No products found." /></div>
          : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--hairline)", textAlign: "left" }}>
                  {["Product", "Store", "Category", "Stock", "Days of cover", "Price"].map(h => (
                    <th key={h} style={{ padding: "10px 16px", fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(r => (
                  <tr key={`${r.id}-${r.outlet_id}`} onClick={() => setSelected(r)} style={{ borderBottom: "1px solid var(--hairline)", cursor: "pointer" }}>
                    <td style={{ padding: "10px 16px" }}>
                      <div style={{ fontWeight: 600 }}>{r.name}</div>
                      <div className="si-mono" style={{ fontSize: 11, color: "var(--muted)" }}>{r.sku || "—"}</div>
                    </td>
                    <td style={{ padding: "10px 16px" }}>{r.outlet_name}</td>
                    <td style={{ padding: "10px 16px", color: "var(--muted)" }}>{r.category_name}</td>
                    <td className="si-mono" style={{ padding: "10px 16px" }}>{r.quantity}</td>
                    <td style={{ padding: "10px 16px" }}><CoverBar days={r.daysOfCover} /></td>
                    <td className="si-mono" style={{ padding: "10px 16px" }}>${r.price?.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </Card>

      <ProductDrawer product={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
