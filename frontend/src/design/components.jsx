// src/design/components.jsx — shared primitives for the 2.0 UI, built on tokens.css
export const Card = ({ children, hover, style = {}, ...rest }) => (
  <div className={`si-card${hover ? " si-card-hover" : ""}`} style={{ padding: 20, ...style }} {...rest}>
    {children}
  </div>
);

export const Button = ({ variant = "primary", size = "md", children, style = {}, ...rest }) => {
  const variants = {
    primary: { background: "var(--ink)", color: "var(--surface)", border: "1px solid var(--ink)" },
    ghost:   { background: "transparent", color: "var(--ink)", border: "1px solid var(--hairline)" },
    money:   { background: "var(--money)", color: "#fff", border: "1px solid var(--money)" },
    risk:    { background: "var(--risk)", color: "#fff", border: "1px solid var(--risk)" },
    subtle:  { background: "var(--surface-2)", color: "var(--ink)", border: "1px solid transparent" },
  };
  const sizes = { sm: { padding: "6px 12px", fontSize: 12 }, md: { padding: "9px 16px", fontSize: 13 } };
  return (
    <button
      style={{
        display: "inline-flex", alignItems: "center", gap: 6, justifyContent: "center",
        borderRadius: "var(--radius-sm)", fontWeight: 600, cursor: "pointer",
        transition: "opacity var(--transition), transform var(--transition)",
        ...variants[variant], ...sizes[size], ...style,
      }}
      onMouseDown={e => (e.currentTarget.style.transform = "scale(0.98)")}
      onMouseUp={e => (e.currentTarget.style.transform = "scale(1)")}
      {...rest}
    >
      {children}
    </button>
  );
};

const PILL_COLORS = {
  money:   { color: "var(--money)", background: "var(--money-bg)" },
  risk:    { color: "var(--risk)", background: "var(--risk-bg)" },
  waiting: { color: "var(--waiting)", background: "var(--waiting-bg)" },
  ai:      { color: "var(--ai)", background: "var(--ai-bg)" },
  neutral: { color: "var(--muted)", background: "var(--surface-2)" },
};

export const Pill = ({ tone = "neutral", children, style = {} }) => (
  <span className="si-pill" style={{ ...PILL_COLORS[tone], ...style }}>{children}</span>
);

// Bill / approval status -> tone + label, used in a few places.
export const STATUS_META = {
  verified:  { label: "Verified",    tone: "money" },
  escalated: { label: "Escalated",   tone: "waiting" },
  needs_human: { label: "Needs human", tone: "risk" },
  received: { label: "Received", tone: "money" },
  processing: { label: "Processing", tone: "ai" },
  pending:   { label: "Pending",     tone: "waiting" },
  approved:  { label: "Approved",    tone: "money" },
  rejected:  { label: "Rejected",    tone: "neutral" },
};
export const StatusPill = ({ status }) => {
  const meta = STATUS_META[status] || { label: status, tone: "neutral" };
  return <Pill tone={meta.tone}>{meta.label}</Pill>;
};

export const StatTile = ({ label, value, tone = "neutral", icon: Icon, mono = true }) => (
  <Card style={{ padding: "18px 20px", flex: 1, minWidth: 150 }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
      <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, letterSpacing: 0.6, textTransform: "uppercase" }}>{label}</div>
      {Icon && <Icon size={16} color={tone === "neutral" ? "var(--muted)" : `var(--${tone})`} />}
    </div>
    <div className={mono ? "si-mono" : ""} style={{ fontSize: 28, fontWeight: 700, color: tone === "neutral" ? "var(--ink)" : `var(--${tone})` }}>
      {value}
    </div>
  </Card>
);

export const Empty = ({ icon: Icon, title, message, action }) => (
  <div style={{ textAlign: "center", padding: "48px 20px", color: "var(--muted)" }}>
    {Icon && <Icon size={28} style={{ marginBottom: 12, opacity: 0.6 }} />}
    {title && <div style={{ fontWeight: 600, color: "var(--ink-soft)", marginBottom: 6 }}>{title}</div>}
    {message && <div style={{ fontSize: 13 }}>{message}</div>}
    {action && <div style={{ marginTop: 16 }}>{action}</div>}
  </div>
);

export const SectionTitle = ({ children, right }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
    <div style={{ fontSize: 14, fontWeight: 700, color: "var(--ink)" }}>{children}</div>
    {right}
  </div>
);

export const Input = (props) => (
  <input
    {...props}
    style={{
      padding: "9px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)",
      background: "var(--surface)", color: "var(--ink)", fontSize: 13, outline: "none", ...props.style,
    }}
  />
);
