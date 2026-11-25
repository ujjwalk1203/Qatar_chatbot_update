import { useMemo } from "react";
import { ductsAtManhole } from "../domain/network.js";
import { boreUtilization, availabilityClass } from "../domain/capacity.js";
import { isCra } from "../domain/permissions.js";
import { operatorName } from "../services/selectors.js";
import { t, tx, isRtl } from "../i18n/index.js";

// Manhole layout ("butterfly") view: the chamber's four walls unfolded around
// its floor, showing where each duct enters and the splice closures inside
// (tender 3.3.3, 3.3.4, 3.4.4).

const AVAIL_COLOR = { available: "#1d8a4e", limited: "#c98a00", full: "#c62828" };
const SPLICE_COLOR = { existing: "#5b6570", "in-service": "#5b6570", reserved: "#1f5fbf", requested: "#6250d6", proposed: "#e0661f" };

export function ManholeLayoutView({ network, manholeId, user, requestsById, threshold, proposedSplice = null, accessWindows = [] }) {
  const mh = network.manholes.find((m) => m.assetId === manholeId);
  const entries = useMemo(() => (mh ? ductsAtManhole(network, manholeId) : []), [network, manholeId, mh]);
  if (!mh) return <div className="empty">{t("Manhole not found.")}</div>;
  const rtl = isRtl();

  const W = 420;
  const H = 330;
  const floor = { x: 120, y: 95, w: 180, h: 130 };
  const wallD = 70;
  const walls = {
    N: { x: floor.x, y: floor.y - wallD, w: floor.w, h: wallD },
    S: { x: floor.x, y: floor.y + floor.h, w: floor.w, h: wallD },
    W: { x: floor.x - wallD, y: floor.y, w: wallD, h: floor.h },
    E: { x: floor.x + floor.w, y: floor.y, w: wallD, h: floor.h },
  };
  const byWall = { N: [], E: [], S: [], W: [] };
  entries.forEach((e) => byWall[e.wall].push(e));

  const splices = [
    ...mh.splices.map((s) => ({ ...s, own: isCra(user) || s.operator === user?.operator })),
    ...(proposedSplice ? [{ ...proposedSplice, status: "proposed", own: true }] : []),
  ];

  const ductBlock = (e, x, y, vertical) => {
    const d = e.duct;
    const n = d.bores.length;
    const cols = vertical || n === 4 ? Math.min(2, n) : Math.min(3, n);
    const r = 6;
    return (
      <g key={d.assetId}>
        {d.bores.map((b, i) => {
          const u = boreUtilization(b, requestsById).pct;
          const cls = availabilityClass(u, threshold);
          const bx = x + (i % cols) * (r * 2 + 3);
          const by = y + Math.floor(i / cols) * (r * 2 + 3);
          return (
            <circle key={b.id} cx={bx} cy={by} r={r} fill={AVAIL_COLOR[cls]} fillOpacity={0.25 + Math.min(0.75, u / 100)} stroke="#3b444d" strokeWidth="0.8">
              <title>{`${d.assetId} ${b.id}: ${t("{pct}% used", { pct: Math.round(u) })}`}</title>
            </circle>
          );
        })}
        <text x={x - r} y={y - r - 4} fontSize="9.5" fill="#1d2125" fontWeight="600">
          {d.assetId}
        </text>
        <text x={x - r} y={y + Math.ceil(n / cols) * (r * 2 + 3) + 4} fontSize="8.5" fill="#6b7480">
          {t("to {id}", { id: e.otherId })}
        </text>
      </g>
    );
  };

  return (
    <div className="drawing">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("Layout of {id}", { id: mh.assetId })}>
        <text x={rtl ? W - 8 : 8} y="16" fontSize="11" fontWeight="600" fill="#47505a" direction={rtl ? "rtl" : undefined}>
          {mh.assetId} - {tx(mh.mhType)} {mh.size ? `(${mh.size})` : ""}
          {t(", ")}
          {tx(mh.street)}
        </text>
        {/* unfolded walls */}
        {Object.entries(walls).map(([k, w]) => (
          <g key={k}>
            <rect x={w.x} y={w.y} width={w.w} height={w.h} fill="#eef1f4" stroke="#7d8790" strokeDasharray="4 3" />
            <text x={w.x + 4} y={w.y + 11} fontSize="9" fill="#6b7480">
              {t({ N: "North wall", S: "South wall", E: "East", W: "West" }[k])}
            </text>
          </g>
        ))}
        {/* floor */}
        <rect x={floor.x} y={floor.y} width={floor.w} height={floor.h} fill="#fff" stroke="#3b444d" strokeWidth="1.6" />
        <text x={floor.x + floor.w / 2} y={floor.y + 14} fontSize="9.5" textAnchor="middle" fill="#6b7480">
          {t("Chamber floor - splice closures")}
        </text>
        {splices.map((s, i) => {
          const sx = floor.x + 14 + (i % 4) * 41;
          const sy = floor.y + 26 + Math.floor(i / 4) * 34;
          const color = SPLICE_COLOR[s.status] || "#5b6570";
          return (
            <g key={i}>
              <rect x={sx} y={sy} width="34" height="22" rx="5" fill={s.status === "proposed" ? "#fff" : color} fillOpacity={s.status === "proposed" ? 1 : 0.9} stroke={color} strokeWidth="1.6" strokeDasharray={s.status === "proposed" ? "3 2" : undefined}>
                <title>{`${s.own ? t(operatorName(s.operator)) : t("Other licensee")}: ${t("{count} x {item}", { count: s.count ?? 0, item: s.type ? tx(s.type.toLowerCase()) : t("splice") })} (${tx(s.status)})`}</title>
              </rect>
              <text x={sx + 17} y={sy + 15} fontSize="10" textAnchor="middle" fill={s.status === "proposed" ? color : "#fff"} fontWeight="700">
                {s.own && s.operator ? `${s.operator[0]}${s.count ?? ""}` : `${s.count ?? ""}`}
              </text>
            </g>
          );
        })}
        {splices.length === 0 && (
          <text x={floor.x + floor.w / 2} y={floor.y + floor.h / 2 + 4} fontSize="10" textAnchor="middle" fill="#9aa4ae">
            {t("No splices recorded")}
          </text>
        )}
        {/* duct entries */}
        {byWall.N.map((e, i) => ductBlock(e, walls.N.x + 18 + i * 62, walls.N.y + 30, false))}
        {byWall.S.map((e, i) => ductBlock(e, walls.S.x + 18 + i * 62, walls.S.y + 30, false))}
        {byWall.W.map((e, i) => ductBlock(e, walls.W.x + 18, walls.W.y + 30 + i * 52, true))}
        {byWall.E.map((e, i) => ductBlock(e, walls.E.x + 18, walls.E.y + 30 + i * 52, true))}
        {accessWindows.length > 0 && (
          <text x={rtl ? W - 8 : 8} y={H - 8} fontSize="10" fill="#1f5fbf" direction={rtl ? "rtl" : undefined}>
            {t("{n} access booking(s):", { n: accessWindows.length })} {accessWindows.map((w) => t("{start} to {end}", { start: w.start, end: w.end })).join(t("; "))}
          </text>
        )}
      </svg>
      <div className="drawing-legend">
        <span><i style={{ background: AVAIL_COLOR.available }} />{t("Bore with space")}</span>
        <span><i style={{ background: AVAIL_COLOR.limited }} />{t("Limited")}</span>
        <span><i style={{ background: AVAIL_COLOR.full }} />{t("At limit")}</span>
        <span><i style={{ background: SPLICE_COLOR.existing, borderRadius: 3 }} />{t("Existing splice")}</span>
        <span><i style={{ background: SPLICE_COLOR.reserved, borderRadius: 3 }} />{t("Reserved")}</span>
        <span><i style={{ background: SPLICE_COLOR.requested, borderRadius: 3 }} />{t("Pending")}</span>
        <span><i style={{ border: `1.5px dashed ${SPLICE_COLOR.proposed}`, borderRadius: 3 }} />{t("This request")}</span>
      </div>
    </div>
  );
}
