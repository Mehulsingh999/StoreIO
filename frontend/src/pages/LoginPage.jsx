// src/pages/LoginPage.jsx
import { useState } from "react";
import { Sparkles, Eye, EyeOff } from "lucide-react";
import { api } from "../api";
import { Button, Input } from "../design/components";

export default function LoginPage({ onLogin }) {
  const [form, setForm] = useState({ username: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const login = async () => {
    if (!form.username || !form.password) return;
    setLoading(true); setError("");
    const data = await api.login(form.username, form.password);
    setLoading(false);
    if (data.error) { setError(data.error); return; }
    localStorage.setItem("token", data.token);
    localStorage.setItem("user", JSON.stringify(data.user));
    onLogin(data.user);
  };

  return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      background: "var(--bg)", padding: 20,
    }}>
      <div className="si-card" style={{ width: 400, padding: "40px 36px" }}>
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div style={{
            width: 48, height: 48, borderRadius: 14, margin: "0 auto 18px",
            background: "var(--ai)", display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <Sparkles size={22} color="#fff" />
          </div>
          <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 34, fontWeight: 400, marginBottom: 8 }}>StoreIO</h1>
          <p style={{ color: "var(--muted)", fontSize: 13 }}>Every bill checked. Every overcharge caught. You just approve.</p>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.6 }}>
              Email
            </label>
            <Input
              style={{ width: "100%" }}
              placeholder="you@company.com"
              value={form.username}
              onChange={set("username")}
              onKeyDown={e => e.key === "Enter" && login()}
            />
          </div>
          <div>
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.6 }}>
              Password
            </label>
            <div style={{ position: "relative" }}>
              <Input
                style={{ width: "100%", paddingRight: 38 }}
                type={showPw ? "text" : "password"}
                placeholder="Enter password"
                value={form.password}
                onChange={set("password")}
                onKeyDown={e => e.key === "Enter" && login()}
              />
              <button onClick={() => setShowPw(v => !v)} style={{
                position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)",
                background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex",
              }}>
                {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {error && (
            <div style={{ background: "var(--risk-bg)", color: "var(--risk)", borderRadius: "var(--radius-sm)", padding: "9px 12px", fontSize: 13 }}>
              {error}
            </div>
          )}

          <Button onClick={login} disabled={loading} style={{ width: "100%", padding: "12px 16px", marginTop: 6 }}>
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </div>

        <p style={{ textAlign: "center", fontSize: 11, color: "var(--muted)", marginTop: 24 }}>
          The AI back office for your store.
        </p>
      </div>
    </div>
  );
}
