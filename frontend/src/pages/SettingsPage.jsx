// src/pages/SettingsPage.jsx
import { useEffect, useRef, useState } from "react";
import { Sun, Moon, Upload, Download, FileSpreadsheet, Plus, Trash2, Sparkles } from "lucide-react";
import { api } from "../api";
import { useApp } from "../contexts/AppContext";
import { useTheme } from "../design/ThemeContext";
import { Card, SectionTitle, Button, Input } from "../design/components";

const SALES_FIELDS = ["date", "store", "sku", "qty", "price"];

function SalesCsvImport() {
  const [step, setStep] = useState("pick"); // pick | map | done
  const [file, setFile] = useState(null);
  const [columns, setColumns] = useState([]);
  const [sample, setSample] = useState([]);
  const [mapping, setMapping] = useState({});
  const [result, setResult] = useState(null);
  const fileRef = useRef();

  const pickFile = async (f) => {
    if (!f) return;
    setFile(f);
    const preview = await api.previewSalesCsv(f);
    if (preview.error) { setResult(preview); return; }
    setColumns(preview.columns);
    setSample(preview.sample);
    // Best-effort default: match canonical names case-insensitively.
    const guess = {};
    for (const field of SALES_FIELDS) {
      const match = preview.columns.find(c => c.toLowerCase() === field);
      if (match) guess[field] = match;
    }
    setMapping(guess);
    setStep("map");
  };

  const confirmImport = async () => {
    const res = await api.importSales(file, mapping);
    setResult(res);
    setStep("done");
  };

  const reset = () => { setStep("pick"); setFile(null); setResult(null); };

  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionTitle>Import sales from your POS</SectionTitle>
      <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>
        StoreIO works next to any POS — upload a CSV export to keep sales velocity accurate without an integration.
      </div>

      {step === "pick" && (
        <>
          <Button variant="ghost" onClick={() => fileRef.current?.click()}><Upload size={13} /> Import sales CSV</Button>
          <input ref={fileRef} type="file" accept=".csv" style={{ display: "none" }} onChange={e => pickFile(e.target.files[0])} />
        </>
      )}

      {step === "map" && (
        <div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>Match your file's columns to what StoreIO expects:</div>
          {SALES_FIELDS.map(field => (
            <div key={field} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
              <div style={{ width: 60, fontSize: 12, textTransform: "capitalize" }}>{field}</div>
              <select value={mapping[field] || ""} onChange={e => setMapping(m => ({ ...m, [field]: e.target.value }))} style={{
                flex: 1, padding: "6px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)",
                background: "var(--surface)", color: "var(--ink)", fontSize: 13,
              }}>
                <option value="">— not mapped —</option>
                {columns.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          ))}
          {sample.length > 0 && (
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 8, marginBottom: 12 }}>
              Preview: {JSON.stringify(sample[0])}
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <Button onClick={confirmImport} disabled={SALES_FIELDS.some(f => !mapping[f])}>Import</Button>
            <Button variant="ghost" onClick={reset}>Cancel</Button>
          </div>
        </div>
      )}

      {step === "done" && result && (
        <div>
          <div style={{ fontSize: 13, color: result.error ? "var(--risk)" : "var(--money)", marginBottom: 10 }}>
            {result.error || `Imported ${result.imported}, skipped ${result.skipped}, ${result.errors?.length || 0} errors.`}
          </div>
          {result.errors?.slice(0, 5).map((e, i) => <div key={i} style={{ fontSize: 11, color: "var(--muted)" }}>{e}</div>)}
          <Button variant="ghost" size="sm" onClick={reset} style={{ marginTop: 10 }}>Import another file</Button>
        </div>
      )}
    </Card>
  );
}

function StoresSection() {
  const { outlets, refreshOutlets } = useApp();
  const [name, setName] = useState("");

  const add = async () => {
    if (!name.trim()) return;
    const r = await api.addOutlet({ name: name.trim() });
    if (!r.error) { setName(""); refreshOutlets(); }
  };
  const del = async (id, n) => {
    if (!confirm(`Delete store "${n}"? This also removes its products and inventory.`)) return;
    await api.deleteOutlet(id);
    refreshOutlets();
  };

  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionTitle>Stores</SectionTitle>
      {outlets.map(o => (
        <div key={o.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: "1px solid var(--hairline)" }}>
          <span style={{ fontSize: 13 }}>{o.name}</span>
          <button onClick={() => del(o.id, o.name)} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }}><Trash2 size={13} /></button>
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <Input value={name} onChange={e => setName(e.target.value)} placeholder="New store name" onKeyDown={e => e.key === "Enter" && add()} style={{ flex: 1 }} />
        <Button variant="ghost" onClick={add}><Plus size={13} /> Add</Button>
      </div>
    </Card>
  );
}

function DemoDataSection() {
  const [present, setPresent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = () => api.getDemoStatus().then(d => setPresent(Boolean(d?.present)));
  useEffect(() => { refresh(); }, []);

  const load = async () => {
    setBusy(true); setMessage("");
    const r = await api.loadDemoData();
    setBusy(false);
    setMessage(r.error ? r.error : `Demo data ready (${r.billsCreated} new bill${r.billsCreated === 1 ? "" : "s"}).`);
    refresh();
  };

  const clear = async () => {
    setBusy(true); setMessage("");
    const r = await api.clearDemoData();
    setBusy(false);
    setConfirmClear(false);
    setMessage(r.error ? r.error : "Demo data removed.");
    refresh();
  };

  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionTitle>Demo data</SectionTitle>
      <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>
        A fixed set of sample suppliers, bills, overcharges and approvals for screenshots or a walkthrough —
        separate from your real data, and safe to add or remove at any time.
        {present != null && (
          <span style={{ marginLeft: 6, color: present ? "var(--waiting)" : "var(--muted)" }}>
            {present ? "Currently present." : "Not currently loaded."}
          </span>
        )}
      </div>

      {!confirmClear ? (
        <div style={{ display: "flex", gap: 8 }}>
          <Button variant="ghost" onClick={load} disabled={busy}><Sparkles size={13} /> Load demo data</Button>
          <Button variant="ghost" onClick={() => setConfirmClear(true)} disabled={busy || !present}><Trash2 size={13} /> Clear demo data</Button>
        </div>
      ) : (
        <div>
          <div style={{ fontSize: 13, marginBottom: 10 }}>
            This removes the demo suppliers, bills, approvals and insights (and nothing else). Continue?
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="risk" onClick={clear} disabled={busy}>Yes, clear it</Button>
            <Button variant="ghost" onClick={() => setConfirmClear(false)} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}

      {message && <div style={{ marginTop: 10, fontSize: 12, color: "var(--money)" }}>{message}</div>}
    </Card>
  );
}

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const user = (() => { try { return JSON.parse(localStorage.getItem("user")); } catch { return null; } })();
  const [importResult, setImportResult] = useState(null);
  const catalogFileRef = useRef();

  const importCatalog = async (file) => {
    if (!file) return;
    setImportResult(null);
    const result = await api.importExcel(file);
    setImportResult(result);
  };

  const downloadTemplate = async () => {
    const blob = await api.downloadTemplate();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "inventory-template.xlsx"; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ padding: "32px 40px", maxWidth: 700 }}>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 28, marginBottom: 20 }}>Settings</div>

      <Card style={{ marginBottom: 18 }}>
        <SectionTitle>Account</SectionTitle>
        <div style={{ fontSize: 13 }}>{user?.display_name || user?.username}</div>
        <div style={{ fontSize: 12, color: "var(--muted)", textTransform: "capitalize" }}>{user?.role}</div>
      </Card>

      <StoresSection />

      <DemoDataSection />

      <Card style={{ marginBottom: 18 }}>
        <SectionTitle>Appearance</SectionTitle>
        <div style={{ display: "flex", gap: 8 }}>
          {[["light", Sun], ["dark", Moon]].map(([t, Icon]) => (
            <button key={t} onClick={() => setTheme(t)} style={{
              display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: "var(--radius-sm)",
              border: `1px solid ${theme === t ? "var(--ink)" : "var(--hairline)"}`,
              background: theme === t ? "var(--surface-2)" : "transparent", fontSize: 13, cursor: "pointer", textTransform: "capitalize",
            }}><Icon size={14} /> {t}</button>
          ))}
        </div>
      </Card>

      <SalesCsvImport />

      <Card>
        <SectionTitle right={<Button variant="ghost" size="sm" onClick={downloadTemplate}><Download size={12} /> Template</Button>}>
          Bulk-import catalog from Excel
        </SectionTitle>
        <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>
          Upload outlets, categories, products and starting stock all at once.
        </div>
        <Button variant="ghost" onClick={() => catalogFileRef.current?.click()}><FileSpreadsheet size={13} /> Choose file…</Button>
        <input ref={catalogFileRef} type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={e => importCatalog(e.target.files[0])} />
        {importResult && (
          <div style={{ marginTop: 10, fontSize: 12, color: importResult.error ? "var(--risk)" : "var(--money)" }}>
            {importResult.error || `Imported ${importResult.imported}, skipped ${importResult.skipped}, ${importResult.errors?.length || 0} errors.`}
          </div>
        )}
      </Card>
    </div>
  );
}
