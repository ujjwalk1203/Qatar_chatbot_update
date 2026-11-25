// Read-side helpers: what each user sees on the map and in lists.

import { ductUtilization, availabilityClass, boreUtilization } from "../domain/capacity.js";
import { isCra, isOperator, visibleRequests } from "../domain/permissions.js";
import { OPERATORS } from "../domain/constants.js";
import { t, tx } from "../i18n/index.js";

export const requestsById = (state) => Object.fromEntries(state.requests.map((r) => [r.id, r]));

// ---------- symbology (one definition feeds both the renderer and the legend) ----------
const L = (value, label, color, style = "solid", width = 4) => ({ value, label, color, style, width });
const P = (value, label, color, outline = "#1f2328") => ({ value, label, color, outline });

export const SYMBOLOGY_MODES = {
  status: {
    label: "Network status",
    ducts: [
      L("available", "Space available", "#1d8a4e"),
      L("limited", "Limited space", "#c98a00"),
      L("full", "At capacity limit", "#c62828"),
      L("pending", "Pending request", "#6250d6", "dash", 5),
      L("reserved", "Reserved", "#1f5fbf", "solid", 6),
      L("blocked", "Blocked", "#5d1a14", "short-dash-dot", 5),
      L("locked", "Locked by CRA", "#6b6b6b", "dash", 4),
      L("design", "Design (PLA)", "#008c8c", "short-dot", 4),
      L("construction", "Construction (PDA)", "#e0661f", "dash", 4),
    ],
    manholes: [
      P("normal", "Manhole / joint box", "#ffffff"),
      P("access", "Access booked", "#1f5fbf"),
      P("access-pending", "Access request pending", "#6250d6"),
      P("locked", "Locked / restricted", "#8a8a8a"),
      P("design", "Design (PLA)", "#7fd6d6", "#006b6b"),
      P("construction", "Construction (PDA)", "#ffb37a", "#a8430a"),
    ],
  },
  requests: {
    label: "Reservation status",
    craOnly: true,
    ducts: [
      L("pending", "Pending", "#6250d6", "dash", 5),
      L("reserved", "Approved / reserved", "#1f5fbf", "solid", 6),
      L("rejected", "Rejected", "#c62828", "short-dash", 4),
      L("expired", "Expired", "#8d6e63", "short-dot", 4),
      L("in-service", "In service", "#1d8a4e", "solid", 4),
      L("none", "No request", "#a3a3a3", "solid", 3),
    ],
  },
  operator: {
    label: "Usage by operator",
    craOnly: true,
    ducts: [
      L("OOREDOO", "Ooredoo", "#2a78d6"),
      L("VODAFONE", "Vodafone", "#eb6834"),
      L("QNBN", "QNBN", "#1baf7a"),
      L("shared", "Shared (no majority)", "#6250d6"),
      L("empty", "Empty", "#a3a3a3", "solid", 3),
    ],
  },
  lifecycle: {
    label: "Project lifecycle",
    ducts: [
      L("design", "Design (PLA)", "#008c8c", "short-dot", 5),
      L("construction", "Construction (PDA)", "#e0661f", "dash", 5),
      L("inplace", "In place (IPL)", "#4d4d4d", "solid", 3),
    ],
  },
};

export const PROJECT_STAGE_COLORS = {
  Design: "#008c8c",
  Construction: "#e0661f",
  "As-built": "#6250d6",
  "In service": "#1d8a4e",
};

function latestRequestOn(assetId, requests) {
  const on = requests.filter((r) => (r.ductIds || []).includes(assetId));
  return on.sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1))[0];
}

function dominantOperator(duct) {
  const area = { OOREDOO: 0, VODAFONE: 0, QNBN: 0 };
  for (const b of duct.bores) {
    for (const c of [...b.cables, ...b.subducts.flatMap((s) => s.cables)]) if (c.operator && area[c.operator] != null) area[c.operator] += c.diameterMm ** 2;
  }
  const total = Object.values(area).reduce((s, v) => s + v, 0);
  if (!total) return "empty";
  const [op, v] = Object.entries(area).sort((a, b) => b[1] - a[1])[0];
  return v / total > 0.5 ? op : "shared";
}

/**
 * Features to draw for a user in a symbology mode. Operators never see other
 * operators' requests - only the resulting occupancy.
 */
export function mapFeatures(state, user, mode = "status") {
  const byId = requestsById(state);
  const threshold = state.rules.allowedUtilizationPct;
  const mine = isOperator(user) ? visibleRequests(user, state.requests) : state.requests;
  const live = (r) => ["SUBMITTED", "UNDER_REVIEW", "REVISION_REQUIRED"].includes(r.status);
  const activeMode = SYMBOLOGY_MODES[mode]?.craOnly && !isCra(user) ? "status" : mode;

  const ducts = state.network.ducts.map((d) => {
    const util = ductUtilization(d, byId);
    const boreUse = d.bores.map((b) => boreUtilization(b, byId).pct);
    const peak = Math.max(0, ...boreUse);
    // A span still has space while its emptiest bore is below the limit
    const availability = availabilityClass(Math.min(...boreUse), threshold);
    const reqs = mine.filter((r) => r.type === "DUCT_RESERVATION" && r.ductIds.includes(d.assetId));
    let sym;
    if (activeMode === "status") {
      if (d.blocked) sym = "blocked";
      else if (d.locked) sym = "locked";
      else if (d.lifecycle === "PLA") sym = "design";
      else if (d.lifecycle === "PDA") sym = "construction";
      else if (reqs.some(live)) sym = "pending";
      else if (reqs.some((r) => r.status === "RESERVED")) sym = "reserved";
      else sym = availability;
    } else if (activeMode === "requests") {
      const r = latestRequestOn(d.assetId, state.requests);
      sym = !r ? "none" : live(r) || r.status === "COMPLETION_NOTICE" ? "pending" : r.status === "RESERVED" ? "reserved" : r.status === "REJECTED" ? "rejected" : r.status === "EXPIRED" ? "expired" : ["IN_SERVICE", "CLOSED"].includes(r.status) ? "in-service" : "none";
    } else if (activeMode === "operator") {
      sym = dominantOperator(d);
    } else {
      sym = d.lifecycle === "PLA" ? "design" : d.lifecycle === "PDA" ? "construction" : "inplace";
    }
    return {
      assetId: d.assetId,
      coords: d.coords,
      attributes: {
        assetId: d.assetId,
        assetType: "Duct span",
        sym,
        ductClass: d.ductClass,
        bores: d.bores.length,
        lengthM: d.lengthM,
        zone: d.zone,
        street: d.street,
        fromMh: d.fromMh,
        toMh: d.toMh,
        lifecycle: d.lifecycle,
        utilPct: Math.round(util),
        peakPct: Math.round(peak),
        availability,
        blocked: d.blocked ? "Yes" : "No",
        locked: d.locked ? "Yes" : "No",
        projectId: d.projectId || "",
        progressPct: d.progressPct ?? 100,
        myRequests: isOperator(user) ? reqs.map((r) => r.id).join(", ") : "",
      },
    };
  });

  const accessReqs = mine.filter((r) => r.type === "MANHOLE_ACCESS");
  const manholes = state.network.manholes.map((m) => {
    const onMh = accessReqs.filter((r) => r.manholeIds.includes(m.assetId));
    let sym = "normal";
    if (m.locked || m.restricted) sym = "locked";
    else if (m.lifecycle === "PLA") sym = "design";
    else if (m.lifecycle === "PDA") sym = "construction";
    else if (onMh.some(live)) sym = "access-pending";
    else if (onMh.some((r) => r.status === "APPROVED")) sym = "access";
    return {
      assetId: m.assetId,
      coords: m.coords,
      attributes: {
        assetId: m.assetId,
        assetType: m.mhType,
        sym,
        size: m.size,
        zone: m.zone,
        street: m.street,
        lifecycle: m.lifecycle,
        locked: m.locked ? "Yes" : "No",
        restricted: m.restricted ? "Yes" : "No",
        splices: m.splices.filter((s) => isCra(user) || s.operator === user?.operator).reduce((s, x) => s + (x.count || 0), 0),
        projectId: m.projectId || "",
        progressPct: m.progressPct ?? 100,
      },
    };
  });

  return {
    mode: activeMode,
    ducts,
    manholes,
    projects: state.network.projects.map((p) => ({ ...p, color: PROJECT_STAGE_COLORS[p.stage] || "#555" })),
    buildings: state.network.buildings,
    legend: {
      ducts: SYMBOLOGY_MODES[activeMode].ducts,
      manholes: SYMBOLOGY_MODES.status.manholes,
    },
  };
}

export function notificationsFor(state, user) {
  if (!user) return [];
  return state.notifications
    .filter((n) => {
      const t = n.to || {};
      return t.userId === user.id || (t.roles || []).includes(user.role) || (t.operator && t.operator === user.operator);
    })
    .sort((a, b) => (a.ts < b.ts ? 1 : -1));
}

export const operatorName = (code) => OPERATORS[code]?.name ?? code ?? "-";

// Search helpers (PIN, blue plate, CRA projects, keyword) - tender 3.3.2
// Labels are built in the current language: results are shown straight away.
export function searchAll(state, { kind, text, building, street, zone }) {
  const q = (text || "").trim().toLowerCase();
  const plate = (b) => t("Building {building}, street {street}, zone {zone}", { building: b.buildingNo, street: b.streetNo, zone: b.zone });
  if (kind === "pin") {
    return state.network.buildings
      .filter((b) => b.pin.includes(q))
      .slice(0, 20)
      .map((b) => ({ type: "point", label: t("PIN {pin}", { pin: b.pin }), sub: t("{name}, building {building}, street {street}, zone {zone}", { name: tx(b.name), building: b.buildingNo, street: b.streetNo, zone: b.zone }), coords: b.coords }));
  }
  if (kind === "building") {
    return state.network.buildings
      .filter((b) => (!building || String(b.buildingNo) === String(building)) && (!street || String(b.streetNo) === String(street)) && (!zone || String(b.zone) === String(zone)))
      .slice(0, 20)
      .map((b) => ({ type: "point", label: plate(b), sub: `${tx(b.name)} - ${t("PIN {pin}", { pin: b.pin })}`, coords: b.coords }));
  }
  if (kind === "project") {
    return state.network.projects
      .filter((p) => !q || p.projectId.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || tx(p.name).toLowerCase().includes(q))
      .map((p) => ({ type: "project", label: tx(p.name), sub: `${p.projectId} - ${t(p.stage)}`, projectId: p.projectId, ring: p.ring }));
  }
  // keyword: asset IDs and street names (English or Arabic street name)
  if (!q) return [];
  const assets = [...state.network.ducts, ...state.network.manholes]
    .filter((a) => a.assetId.toLowerCase().includes(q) || a.street.toLowerCase().includes(q) || tx(a.street).includes(text.trim()))
    .slice(0, 25);
  return assets.map((a) => ({
    type: "asset",
    label: a.assetId,
    sub: `${a.assetType === "DUCT" ? t("{class} duct span", { class: tx(a.ductClass) }) : tx(a.mhType)} - ${tx(a.street)}${t(", ")}${t("zone {zone}", { zone: a.zone })}`,
    assetIds: [a.assetId],
  }));
}
