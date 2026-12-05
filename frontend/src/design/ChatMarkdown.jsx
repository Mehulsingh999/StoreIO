// src/design/ChatMarkdown.jsx — renders assistant chat replies (GFM
// markdown: bold, lists, tables, code) styled with the app's design tokens.
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const components = {
  p:  ({ children }) => <p style={{ margin: "0 0 10px", lineHeight: 1.6 }}>{children}</p>,
  strong: ({ children }) => <strong style={{ fontWeight: 700 }}>{children}</strong>,
  em: ({ children }) => <em>{children}</em>,
  ul: ({ children }) => <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>{children}</ul>,
  ol: ({ children }) => <ol style={{ margin: "0 0 10px", paddingLeft: 20 }}>{children}</ol>,
  li: ({ children }) => <li style={{ marginBottom: 4 }}>{children}</li>,
  h1: ({ children }) => <div style={{ fontSize: 16, fontWeight: 700, margin: "4px 0 8px" }}>{children}</div>,
  h2: ({ children }) => <div style={{ fontSize: 15, fontWeight: 700, margin: "4px 0 8px" }}>{children}</div>,
  h3: ({ children }) => <div style={{ fontSize: 14, fontWeight: 700, margin: "4px 0 6px" }}>{children}</div>,
  a:  ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: "var(--ai)" }}>{children}</a>
  ),
  blockquote: ({ children }) => (
    <blockquote style={{
      margin: "0 0 10px", padding: "2px 12px", borderLeft: "2px solid var(--hairline)", color: "var(--ink-soft)",
    }}>{children}</blockquote>
  ),
  code: ({ inline, children }) =>
    inline ? (
      <code style={{
        fontFamily: "var(--font-mono)", fontSize: 12.5, background: "var(--surface-2)",
        padding: "1px 5px", borderRadius: 4,
      }}>{children}</code>
    ) : (
      <code style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}>{children}</code>
    ),
  pre: ({ children }) => (
    <pre style={{
      fontFamily: "var(--font-mono)", fontSize: 12.5, background: "var(--surface-2)",
      padding: 10, borderRadius: 8, overflowX: "auto", margin: "0 0 10px",
    }}>{children}</pre>
  ),
  table: ({ children }) => (
    <div style={{ overflowX: "auto", marginBottom: 10 }}>
      <table style={{ borderCollapse: "collapse", fontSize: 13, width: "100%" }}>{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  th: ({ children }) => (
    <th style={{
      textAlign: "left", padding: "6px 10px", borderBottom: "1px solid var(--hairline)",
      color: "var(--muted)", fontWeight: 600, fontSize: 12,
    }}>{children}</th>
  ),
  td: ({ children }) => (
    <td style={{ padding: "6px 10px", borderBottom: "1px solid var(--hairline)" }}>{children}</td>
  ),
};

export default function ChatMarkdown({ content }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {content}
    </ReactMarkdown>
  );
}
