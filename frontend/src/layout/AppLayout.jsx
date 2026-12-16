// src/layout/AppLayout.jsx
import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  Sparkles, Receipt, CheckSquare, Package, Truck, Bot, Settings, ChartLine,
  Sun, Moon, LogOut, ChevronDown, Menu, X,
} from "lucide-react";
import { api } from "../api";
import { useApp } from "../contexts/AppContext";
import { useTheme } from "../design/ThemeContext";

const NAV = [
  { to: "/",            Icon: Sparkles,    label: "Today" },
  { to: "/bills",        Icon: Receipt,     label: "Bills" },
  { to: "/approvals",    Icon: CheckSquare, label: "Approvals", badge: true },
  { to: "/inventory",    Icon: Package,     label: "Inventory" },
  { to: "/suppliers",    Icon: Truck,       label: "Suppliers" },
  { to: "/analytics",    Icon: ChartLine,   label: "Analytics" },
  { to: "/chat",         Icon: Bot,         label: "Ask StoreIO" },
  { to: "/settings",     Icon: Settings,    label: "Settings" },
];

function StoreSwitcher() {
  const { outlets, selectedOutlet, setSelectedOutlet } = useApp();
  const [open, setOpen] = useState(false);
  const label = selectedOutlet ? outlets.find(o => o.id === selectedOutlet)?.name : "All stores";

  return (
    <div style={{ position: "relative", marginBottom: 20 }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "9px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)",
          background: "var(--surface-2)", color: "var(--ink)", fontSize: 13, fontWeight: 600, cursor: "pointer",
        }}
      >
        {label} <ChevronDown size={14} />
      </button>
      {open && (
        <div style={{
          position: "absolute", top: "110%", left: 0, right: 0, zIndex: 10,
          background: "var(--surface)", border: "1px solid var(--hairline)", borderRadius: "var(--radius-sm)",
          boxShadow: "var(--shadow-hover)", overflow: "hidden",
        }}>
          <div
            onClick={() => { setSelectedOutlet(null); setOpen(false); }}
            style={{ padding: "8px 12px", fontSize: 13, cursor: "pointer", fontWeight: !selectedOutlet ? 700 : 400 }}
          >All stores</div>
          {outlets.map(o => (
            <div
              key={o.id}
              onClick={() => { setSelectedOutlet(o.id); setOpen(false); }}
              style={{ padding: "8px 12px", fontSize: 13, cursor: "pointer", fontWeight: selectedOutlet === o.id ? 700 : 400 }}
            >{o.name}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AppLayout({ user, onLogout }) {
  const displayName = user.display_name || user.username;
  const { theme, toggleTheme } = useTheme();
  const [pendingCount, setPendingCount] = useState(0);
  const [hasDemoData, setHasDemoData] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    api.getApprovals("pending").then(d => Array.isArray(d) && setPendingCount(d.length));
    api.getDemoStatus().then(d => setHasDemoData(Boolean(d?.present)));
  }, []);

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "var(--bg)" }}>
      {mobileOpen && (
        <div onClick={() => setMobileOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.4)", zIndex: 19 }} className="si-hide-desktop" />
      )}

      <aside className={`si-sidebar${mobileOpen ? " si-sidebar-open" : ""}`} style={{
        width: 240, flexShrink: 0, borderRight: "1px solid var(--hairline)",
        display: "flex", flexDirection: "column", padding: "24px 16px",
        zIndex: 20, background: "var(--bg)",
      }}>
        <button onClick={() => setMobileOpen(false)} style={{ alignSelf: "flex-end", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", marginBottom: 8 }} className="si-hide-desktop">
          <X size={18} />
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 24, paddingLeft: 4 }}>
          <div style={{ width: 30, height: 30, borderRadius: 9, background: "var(--ai)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Sparkles size={15} color="#fff" />
          </div>
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 20, fontStyle: "italic" }}>StoreIO</div>
          {hasDemoData && (
            <span className="si-pill" style={{ background: "var(--waiting-bg)", color: "var(--waiting)" }}>
              Demo data
            </span>
          )}
        </div>

        <StoreSwitcher />

        <nav style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
          {NAV.map(n => (
            <NavLink
              key={n.to} to={n.to} end={n.to === "/"}
              style={({ isActive }) => ({
                display: "flex", alignItems: "center", gap: 10, padding: "9px 10px", borderRadius: "var(--radius-sm)",
                textDecoration: "none", fontSize: 13, fontWeight: isActive ? 700 : 500,
                color: isActive ? "var(--ink)" : "var(--ink-soft)",
                background: isActive ? "var(--surface-2)" : "transparent",
              })}
            >
              <n.Icon size={16} />
              <span style={{ flex: 1 }}>{n.label}</span>
              {n.badge && pendingCount > 0 && (
                <span style={{
                  background: "var(--waiting)", color: "#fff", fontSize: 11, fontWeight: 700,
                  borderRadius: 999, padding: "1px 7px", minWidth: 18, textAlign: "center",
                }}>{pendingCount}</span>
              )}
            </NavLink>
          ))}
        </nav>

        <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <button onClick={toggleTheme} style={{ display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", color: "var(--ink-soft)", fontSize: 13, cursor: "pointer", padding: "6px 4px" }}>
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />} {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px" }}>
            <div style={{ width: 26, height: 26, borderRadius: "50%", background: "var(--ai)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 11, fontWeight: 700 }}>
              {displayName?.[0]?.toUpperCase()}
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{displayName}</div>
            <button onClick={onLogout} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }}>
              <LogOut size={14} />
            </button>
          </div>
          <div style={{ fontSize: 10, color: "var(--muted)", paddingLeft: 4 }}>The AI back office for your store.</div>
        </div>
      </aside>

      <main style={{ flex: 1, minWidth: 0 }}>
        <div className="si-mobile-topbar" style={{ padding: "14px 16px", borderBottom: "1px solid var(--hairline)", alignItems: "center", gap: 10 }}>
          <button onClick={() => setMobileOpen(true)} style={{ background: "none", border: "none", color: "var(--ink)", cursor: "pointer" }}>
            <Menu size={20} />
          </button>
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 18, fontStyle: "italic" }}>StoreIO</div>
        </div>
        <Outlet />
      </main>
    </div>
  );
}
