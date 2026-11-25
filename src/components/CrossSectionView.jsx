import { useMemo } from "react";
import { boreUtilization, circleArea, occupyingCables } from "../domain/capacity.js";
import { describeCableForViewer } from "../domain/permissions.js";
import { operatorName } from "../services/selectors.js";
import { t, tx, isRtl } from "../i18n/index.js";

// Duct cross-section ("detail view"): the duct bank cut open, each bore drawn
// to scale with its sub-ducts and cables (tender 3.3.3, 3.4.4).

export const CABLE_COLORS = {
  "in-service": "#5b6570",
  reserved: "#1f5fbf",
  requested: "#6250d6",
  proposed: "#e0661f",
};
const LABELS = { "in-service": "In service", reserved: "Reserved", requested: "Requested (pending)", proposed: "This request" };
const statusLabel = (s) => (LABELS[s] ? t(LABELS[s]) : s);
const who = (shown) => (shown.operator ? `${t(", ")}${t(operatorName(shown.operator))}` : shown.label ? `${t(", ")}${t(shown.label)}` : "");

// Deterministic circle packing inside a bore (good enough for a schematic)
function packCircles(R, radii) {
  const placed = [];
  for (const r of radii) {
    let spot = null;
    for (let ring = 0; ring <= R - r && !spot; ring += 2) {
      const steps = ring === 0 ? 1 : Math.max(6, Math.floor((2 * Math.PI * ring) / 3));
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * 2 * Math.PI + ring * 0.37;
        const x = ring * Math.cos(a);
        const y = ring * Math.sin(a);
        if (Math.hypot(x, y) + r > R - 1) continue;
        if (placed.every((p) => Math.hypot(p.x - x, p.y - y) >= p.r + r + 0.6)) {
          spot = { x, y, r };
          break;
        }
      }
    }
    placed.push(spot || { x: 0, y: 0, r, overflow: true });
  }
  return placed;
}

export function CrossSectionView({ duct, user, requestsById, threshold, proposed = [], highlightRequestId = null, compact = false }) {
  const layout = useMemo(() => {
    const n = duct.bores.length;
    const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const R = compact ? 34 : 46;
    const scale = R / 50; // px per mm (bores are 100 mm)
    const gap = R * 2 + 30;
    const padX = 34;
    const padTop = 30;
    return { cols, rows, R, scale, gap, padX, padTop, width: padX * 2 + gap * (cols - 1) + R * 2, height: padTop + gap * rows + 6 };
  }, [duct.bores.length, compact]);

  const { cols, R, scale, gap, padX, padTop, width, height } = layout;
  const limitR = R * Math.sqrt(threshold / 100);
  const rtl = isRtl();

  return (
    <div className="drawing">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t("Cross-section of {id}", { id: duct.assetId })}>
        <defs>
          <pattern id={`hatch-${duct.assetId}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#cfd5db" strokeWidth="1" />
          </pattern>
        </defs>
        <text x={rtl ? width - (padX - 20) : padX - 20} y={16} fontSize="11" fill="#47505a" fontWeight="600" direction={rtl ? "rtl" : undefined}>
          {t("{id} - {class} duct bank, {from} to {to}", { id: duct.assetId, class: tx(duct.ductClass), from: duct.fromMh, to: duct.toMh })}
        </text>
        <rect x={padX - 22} y={padTop - 8} width={width - (padX - 22) * 2} height={height - padTop + 2} rx="10" fill={`url(#hatch-${duct.assetId})`} stroke="#9aa4ae" />
        {duct.bores.map((b, i) => {
          const cx = padX + R + (i % cols) * gap;
          const cy = padTop + R + 6 + Math.floor(i / cols) * gap;
          const util = boreUtilization(b, requestsById);
          const mine = proposed.filter((p) => p.boreId === b.id);
          const over = util.pct > threshold + 1e-9;
          return (
            <g key={b.id}>
              <circle cx={cx} cy={cy} r={R} fill="#fff" stroke="#3b444d" strokeWidth="1.5" />
              {b.subducts.length > 0 ? (
                b.subducts.map((sd, k) => {
                  const off = R * 0.45;
                  const sx = cx + (k % 2 ? off : -off);
                  const sy = cy + (k < 2 ? -off : off);
                  const sr = (sd.diameterMm / 2) * scale;
                  const occ = occupyingCables(sd, requestsById)[0];
                  const prop = mine.find((p) => p.subductId === sd.id);
                  const c = prop ? { ...prop, status: "proposed" } : occ;
                  const shown = c ? describeCableForViewer(c, user) : null;
                  return (
                    <g key={sd.id}>
                      <circle cx={sx} cy={sy} r={sr} fill="#f3f5f7" stroke="#7d8790" />
                      {c && (
                        <circle cx={sx} cy={sy} r={Math.min(sr - 1.5, (c.diameterMm / 2) * scale)} fill={CABLE_COLORS[c.status] || "#999"} stroke={c.reservationId && c.reservationId === highlightRequestId ? "#e0661f" : prop ? "#7a2e00" : "none"} strokeWidth={c.reservationId === highlightRequestId ? 2 : prop ? 1.2 : 0}>
                          <title>{`${b.id} / ${sd.id}: ${c.cableType}${t(", ")}${statusLabel(c.status)}${who(shown)}${shown.reservationId ? `${t(", ")}${shown.reservationId}` : ""}`}</title>
                        </circle>
                      )}
                      {!c && <title>{`${b.id} / ${sd.id}: ${t("free sub-duct ({mm} mm)", { mm: sd.diameterMm })}`}</title>}
                    </g>
                  );
                })
              ) : (
                <>
                  <circle cx={cx} cy={cy} r={limitR} fill="none" stroke="#c62828" strokeOpacity="0.45" strokeDasharray="3 3">
                    <title>{t("{pct}% allowed-space limit", { pct: threshold })}</title>
                  </circle>
                  {(() => {
                    const cables = [...occupyingCables(b, requestsById), ...mine.map((p) => ({ ...p, status: "proposed" }))];
                    const spots = packCircles(R - 2, cables.map((c) => (c.diameterMm / 2) * scale));
                    return cables.map((c, k) => {
                      const shown = describeCableForViewer(c, user);
                      const isHi = c.reservationId && c.reservationId === highlightRequestId;
                      return (
                        <circle key={k} cx={cx + spots[k].x} cy={cy + spots[k].y} r={spots[k].r} fill={CABLE_COLORS[c.status] || "#999"} stroke={c.status === "proposed" ? "#7a2e00" : isHi ? "#e0661f" : "#fff"} strokeWidth={isHi ? 2 : c.status === "proposed" ? 1.2 : 0.6}>
                          <title>{`${b.id}: ${c.cableType} (${t("{n} mm", { n: c.diameterMm })})${t(", ")}${statusLabel(c.status)}${who(shown)}${shown.reservationId ? `${t(", ")}${shown.reservationId}` : ""}`}</title>
                        </circle>
                      );
                    });
                  })()}
                </>
              )}
              <text x={cx} y={cy + R + 13} fontSize="10.5" textAnchor="middle" fill={over ? "#b42323" : "#47505a"} fontWeight={over ? 700 : 500}>
                {b.id} {Math.round(util.pct)}%{over ? ` ${t("over limit")}` : ""}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="drawing-legend">
        {Object.entries(LABELS).map(([k, v]) => (
          <span key={k}>
            <i style={{ background: CABLE_COLORS[k] }} />
            {t(v)}
          </span>
        ))}
        <span>
          <i style={{ border: "1.5px dashed #c62828", background: "transparent" }} />
          {t("{pct}% limit (open bores)", { pct: threshold })}
        </span>
      </div>
    </div>
  );
}

export const boreAreaMm2 = (b) => circleArea(b.diameterMm);
