// src/pages/AskStoreIOPage.jsx
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bot, Send, ChevronDown, ChevronRight, CheckCircle2, Clock, AlertTriangle, RotateCcw } from "lucide-react";
import { api } from "../api";
import { Button } from "../design/components";
import ChatMarkdown from "../design/ChatMarkdown";

const TOOL_LABELS = {
  search_products: (i) => `Searched products for "${i.query}"`,
  get_stock: (i) => `Checked stock for ${i.sku} at ${i.store}`,
  get_sales: (i) => `Checked sales for ${i.sku} at ${i.store}`,
  low_stock: (i) => `Checked what's low on stock at ${i.store}`,
  get_insights: (i) => `Checked insights for ${i.store}`,
  adjust_stock: (i) => `Adjusted stock for ${i.sku} at ${i.store} (${i.delta > 0 ? "+" : ""}${i.delta})`,
  propose_order: (i) => `Proposed an order from ${i.supplier} to ${i.store}`,
  propose_transfer: (i) => `Proposed a transfer of ${i.sku} from ${i.from_store} to ${i.to_store}`,
};

function ToolChip({ call }) {
  const [open, setOpen] = useState(false);
  const label = (TOOL_LABELS[call.tool]?.(call.input) || call.tool).toString();
  const held = call.decision === "held";

  return (
    <div style={{ marginBottom: 6 }}>
      <button onClick={() => setOpen(o => !o)} style={{
        display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12,
        background: "var(--ai-bg)", color: "var(--ai)", border: "none",
        borderRadius: 999, padding: "4px 10px", cursor: "pointer",
      }}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {label}
      </button>
      {held && (
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4, marginLeft: 8, fontSize: 12, color: "var(--waiting)" }}>
          <Clock size={12} /> Sent to Approvals
          {call.approvalId && <Link to="/approvals" style={{ color: "var(--waiting)" }}>#{call.approvalId}</Link>}
        </div>
      )}
      {open && (
        <pre style={{
          fontSize: 11, background: "var(--surface-2)", padding: 10, borderRadius: 8, marginTop: 4,
          overflowX: "auto", fontFamily: "var(--font-mono)",
        }}>{JSON.stringify(call.result ?? call.input, null, 2)}</pre>
      )}
    </div>
  );
}

const WELCOME = "Hi! I'm StoreIO — ask me about stock, sales, or anomalies across your stores. I can also propose orders, transfers and stock corrections (those always go to Approvals first).";

export default function AskStoreIOPage() {
  const [messages, setMessages] = useState([{ role: "assistant", content: WELCOME }]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null); // { reason, retryPayload }
  const endRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, loading, error]);

  // Shared by send() and the Retry button — never left uncaught, so a
  // network failure or the 60s timeout can't leave "Thinking…" stuck forever.
  const sendMessages = async (payload) => {
    setError(null);
    setLoading(true);
    try {
      const data = await api.chat(payload.map(m => ({ role: m.role, content: m.content })));
      setMessages(m => [...m, { role: "assistant", content: data.reply || data.error || "Something went wrong.", toolCalls: data.toolCalls }]);
    } catch (e) {
      const reason = e.name === "AbortError" ? "the request timed out after 60 seconds" : (e.message || "a network error occurred");
      setError({ reason, retryPayload: payload });
    } finally {
      setLoading(false);
    }
  };

  const send = (text) => {
    const q = (text ?? input).trim();
    if (!q || loading) return;
    setInput("");
    const next = [...messages, { role: "user", content: q }];
    setMessages(next);
    sendMessages(next);
  };

  const retry = () => {
    if (!error) return;
    sendMessages(error.retryPayload);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", padding: "28px 40px" }}>
      <div style={{ marginBottom: 18 }}>
        <div style={{ fontFamily: "var(--font-serif)", fontSize: 26 }}>Ask StoreIO</div>
        <div style={{ color: "var(--muted)", fontSize: 13 }}>The AI back office for your store.</div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
        {messages.map((m, i) => (
          <div key={i} style={{ display: "flex", gap: 10, justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
            {m.role === "assistant" && <div style={{ width: 28, height: 28, borderRadius: 9, background: "var(--ai)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Bot size={14} color="#fff" /></div>}
            <div style={{ maxWidth: "70%" }}>
              {m.toolCalls?.length > 0 && <div style={{ marginBottom: 6 }}>{m.toolCalls.map((c, j) => <ToolChip key={j} call={c} />)}</div>}
              <div style={{
                padding: "11px 15px", borderRadius: 14, fontSize: 14, lineHeight: 1.6,
                background: m.role === "user" ? "var(--ink)" : "var(--surface)",
                color: m.role === "user" ? "var(--surface)" : "var(--ink)",
                border: m.role === "assistant" ? "1px solid var(--hairline)" : "none",
                whiteSpace: m.role === "user" ? "pre-wrap" : "normal",
              }}>
                {m.role === "assistant" ? <ChatMarkdown content={m.content} /> : m.content}
              </div>
            </div>
          </div>
        ))}
        {loading && <div style={{ fontSize: 13, color: "var(--muted)", paddingLeft: 38 }}>Thinking…</div>}
        {error && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, paddingLeft: 38 }}>
            <AlertTriangle size={14} color="var(--risk)" />
            <span style={{ fontSize: 13, color: "var(--risk)" }}>StoreIO couldn't reach the AI: {error.reason}</span>
            <Button variant="ghost" size="sm" onClick={retry}><RotateCcw size={12} /> Retry</Button>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 14, borderTop: "1px solid var(--hairline)", paddingTop: 14 }}>
        <input
          value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && send()}
          placeholder="Ask about stock, sales, or anomalies…"
          style={{ flex: 1, padding: "11px 14px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)", background: "var(--surface)", color: "var(--ink)", fontSize: 14, outline: "none" }}
        />
        <Button onClick={() => send()} disabled={loading || !input.trim()}><Send size={14} /></Button>
      </div>
    </div>
  );
}
