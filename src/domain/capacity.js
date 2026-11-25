// Duct space capacity rules (tender 2.3.2, 3.3.3, 3.4.4).
//
// A duct span is a bank of bores. A bore is either "open" (cables share the
// bore) or "subducted" (each sub-duct takes one cable). Utilisation is the
// cable cross-section area divided by the usable area, and may not exceed the
// CRA-configured Allowed Space % (default 75%).

import { HOLDS_SPACE } from "./constants.js";

export const circleArea = (diameterMm) => Math.PI * (diameterMm / 2) ** 2;

export function cableDiameter(cableTypes, code) {
  return cableTypes.find((c) => c.code === code)?.diameterMm ?? 12;
}

// Cables counted as occupying space: in-service cables plus cables held by
// requests that are still live (first come, first served).
export function occupyingCables(container, requestsById) {
  return (container.cables || []).filter((c) => {
    if (c.status === "in-service") return true;
    const req = requestsById?.[c.reservationId];
    return req ? HOLDS_SPACE.includes(req.status) : c.status !== "released";
  });
}

export function boreUtilization(bore, requestsById) {
  if (bore.subducts?.length) {
    const used = bore.subducts.filter((sd) => occupyingCables(sd, requestsById).length > 0).length;
    return { pct: (used / bore.subducts.length) * 100, used, total: bore.subducts.length, mode: "subducts" };
  }
  const usedArea = occupyingCables(bore, requestsById).reduce((s, c) => s + circleArea(c.diameterMm), 0);
  const area = circleArea(bore.diameterMm);
  return { pct: (usedArea / area) * 100, usedArea, area, mode: "area" };
}

export function ductUtilization(duct, requestsById) {
  if (!duct.bores?.length) return 0;
  const total = duct.bores.reduce((s, b) => s + boreUtilization(b, requestsById).pct, 0);
  return total / duct.bores.length;
}

export function availabilityClass(pct, thresholdPct) {
  if (pct >= thresholdPct) return "full";
  if (pct >= thresholdPct * 0.66) return "limited";
  return "available";
}

/**
 * Try to place the requested cables in a duct without breaking the threshold.
 * @param duct span with bores
 * @param requested array of { cableType, diameterMm }
 * @returns {{ ok, placements, failures, before, after }}
 */
export function allocateCables(duct, requested, thresholdPct, requestsById) {
  const state = duct.bores.map((b) => {
    if (b.subducts?.length) {
      return {
        id: b.id,
        mode: "subducts",
        free: b.subducts.filter((sd) => occupyingCables(sd, requestsById).length === 0).map((sd) => sd),
        total: b.subducts.length,
        used: b.subducts.length - b.subducts.filter((sd) => occupyingCables(sd, requestsById).length === 0).length,
      };
    }
    const area = circleArea(b.diameterMm);
    const usedArea = occupyingCables(b, requestsById).reduce((s, c) => s + circleArea(c.diameterMm), 0);
    return { id: b.id, mode: "area", area, usedArea, diameterMm: b.diameterMm };
  });

  const pctOf = (s) => (s.mode === "subducts" ? (s.used / s.total) * 100 : (s.usedArea / s.area) * 100);
  const before = Object.fromEntries(state.map((s) => [s.id, pctOf(s)]));

  const placements = [];
  const failures = [];
  const ordered = [...requested].sort((a, b) => b.diameterMm - a.diameterMm);

  for (const cable of ordered) {
    const cArea = circleArea(cable.diameterMm);
    let placed = false;

    // 1) an empty sub-duct the cable fits in, without overfilling the sub-duct
    for (const s of state) {
      if (s.mode !== "subducts" || placed) continue;
      const usedPctAfter = ((s.used + 1) / s.total) * 100;
      if (usedPctAfter > thresholdPct + 1e-9) continue;
      const idx = s.free.findIndex((sd) => cArea / circleArea(sd.diameterMm) <= thresholdPct / 100);
      if (idx >= 0) {
        const [sd] = s.free.splice(idx, 1);
        s.used += 1;
        placements.push({ boreId: s.id, subductId: sd.id, ...cable });
        placed = true;
      }
    }
    // 2) the open bore with the most headroom that stays under the threshold
    if (!placed) {
      const candidates = state
        .filter((s) => s.mode === "area" && ((s.usedArea + cArea) / s.area) * 100 <= thresholdPct + 1e-9)
        .sort((a, b) => a.usedArea / a.area - b.usedArea / b.area);
      if (candidates.length) {
        const s = candidates[0];
        s.usedArea += cArea;
        placements.push({ boreId: s.id, subductId: null, ...cable });
        placed = true;
      }
    }
    if (!placed) failures.push(cable);
  }

  const after = Object.fromEntries(state.map((s) => [s.id, pctOf(s)]));
  return { ok: failures.length === 0, placements, failures, before, after };
}

// Expand a cable spec (type + count) into individual cables
export function expandCables(cableTypes, cableTypeCode, count) {
  const d = cableDiameter(cableTypes, cableTypeCode);
  return Array.from({ length: Math.max(0, count | 0) }, () => ({ cableType: cableTypeCode, diameterMm: d }));
}
