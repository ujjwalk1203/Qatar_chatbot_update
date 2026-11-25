import { useState } from "react";

// Horizontal bar chart (one measure, one axis). Colour encodes identity only
// when the caller passes per-row colours (operators); otherwise one hue.
export function BarChart({ rows, format = (v) => v, color = "#2a78d6", label }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure className="bar-chart" style={{ margin: 0 }} aria-label={label}>
      {rows.map((r, i) => (
        <div className="bar-row" key={r.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} title={`${r.label}: ${format(r.value)}${r.note ? ` - ${r.note}` : ""}`}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.label}</span>
          <span className="track">
            <span className="fill" style={{ display: "block", width: `${(r.value / max) * 100}%`, background: r.color || color, opacity: hover == null || hover === i ? 1 : 0.55 }} />
          </span>
          <span className="num" style={{ textAlign: "end", color: "var(--ink-2)" }}>{format(r.value)}</span>
        </div>
      ))}
    </figure>
  );
}

export function Stat({ value, label, attention = false, sub }) {
  return (
    <div className={`stat ${attention ? "attention" : ""}`}>
      <div className="value">{value}</div>
      <div className="label">{label}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}
