// Sample network for the prototype: a fictional duct grid in West Bay, Doha.
// Placed on land north-west of the Corniche (it used to run into Doha Bay);
// spans are about 140 m long.
// Generated deterministically so every run shows the same data. In production
// this comes from the Utility Network feature services (structure lines =
// duct spans, structure junctions = manholes, containment = cables in bores).

import { OPERATOR_CODES, DEFAULT_RULES } from "../domain/constants.js";
import { pathLengthMeters } from "../domain/geo.js";
import { circleArea } from "../domain/capacity.js";

function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LON0 = 51.5206;
const LAT0 = 25.3171;
const DX = 0.00136;
const DY = 0.00116;
const COLS = 8;
const ROWS = 6;

const zoneFor = (c) => (c < 3 ? 60 : c < 6 ? 61 : 63);
const ewStreet = (r) => `Street ${820 + r * 2}`;
const nsStreet = (c) => `Street ${901 + c}`;

export function generateNetwork() {
  const rnd = mulberry32(20260115);
  const jitter = () => (rnd() - 0.5) * 0.0003;
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const cableTypes = DEFAULT_RULES.cableTypes.filter((c) => c.code.startsWith("SMF"));

  const manholes = [];
  const ducts = [];
  const nodeId = (r, c) => `MH-${1000 + r * 10 + c}`;

  const addManhole = (r, c, lifecycle = "IPL", projectId = null) => {
    const isJB = (r + c) % 3 === 0;
    const id = nodeId(r, c);
    const coords = [LON0 + c * DX + jitter(), LAT0 + r * DY + jitter()];
    const splices = [];
    if (lifecycle === "IPL") {
      for (const op of OPERATOR_CODES) {
        if (rnd() < 0.45) splices.push({ operator: op, count: 1 + Math.floor(rnd() * 3), type: pick(["STRAIGHT", "BRANCH"]), status: "existing" });
      }
    }
    manholes.push({
      assetId: id,
      assetType: "MANHOLE",
      mhType: isJB ? "Joint box" : "Manhole",
      size: isJB ? "JB-2 (1.2 x 0.6 m)" : "MH-4 (2.4 x 1.2 m)",
      zone: zoneFor(c),
      street: c % 2 === 0 ? ewStreet(r) : nsStreet(c),
      coords,
      lifecycle,
      projectId,
      locked: false,
      restricted: false,
      splices,
      progressPct: lifecycle === "PDA" ? Math.round(rnd() * 80) : lifecycle === "PLA" ? 0 : 100,
    });
    return id;
  };

  let ductSeq = 1;
  const makeBores = (n) =>
    Array.from({ length: n }, (_, i) => {
      const subducted = rnd() < 0.3;
      return {
        id: `Bore-${String(i + 1).padStart(2, "0")}`,
        diameterMm: 100,
        cables: [],
        subducts: subducted ? Array.from({ length: 4 }, (_, k) => ({ id: `SD-${k + 1}`, diameterMm: 32, cables: [] })) : [],
      };
    });

  const addDuct = (a, b, { bores, lifecycle = "IPL", projectId = null, street, load = null }) => {
    const ma = manholes.find((m) => m.assetId === a);
    const mb = manholes.find((m) => m.assetId === b);
    const id = `DS-${String(ductSeq++).padStart(4, "0")}`;
    const d = {
      assetId: id,
      assetType: "DUCT",
      fromMh: a,
      toMh: b,
      coords: [ma.coords, mb.coords],
      lengthM: Math.round(pathLengthMeters([ma.coords, mb.coords])),
      ductClass: `${bores}-way`,
      bores: makeBores(bores),
      zone: ma.zone,
      street,
      lifecycle,
      projectId,
      blocked: false,
      locked: false,
      progressPct: lifecycle === "PDA" ? Math.round(rnd() * 90) : lifecycle === "PLA" ? 0 : 100,
    };
    if (lifecycle === "IPL") fillExisting(d, load ?? 0.08 + rnd() * 0.45);
    ducts.push(d);
    return d;
  };

  // In-service legacy cables up to a target fill per bore
  const fillExisting = (d, target) => {
    for (const bore of d.bores) {
      const t = Math.min(0.85, target + (rnd() - 0.5) * 0.3);
      if (bore.subducts.length) {
        const maxFilled = Math.floor(bore.subducts.length * 0.75);
        for (const sd of bore.subducts) {
          if (bore.subducts.filter((x) => x.cables.length).length >= maxFilled) break;
          if (rnd() < t) {
            const ct = pick(cableTypes);
            sd.cables.push({ id: `C-${d.assetId}-${bore.id}-${sd.id}`, operator: pick(OPERATOR_CODES), cableType: ct.code, diameterMm: ct.diameterMm, status: "in-service", reservationId: null });
          }
        }
      } else {
        const area = circleArea(bore.diameterMm);
        let used = 0;
        let k = 0;
        while (true) {
          const ct = pick(cableTypes);
          const a = circleArea(ct.diameterMm);
          if ((used + a) / area > t || (used + a) / area > 0.85) break;
          used += a;
          bore.cables.push({ id: `C-${d.assetId}-${bore.id}-${++k}`, operator: pick(OPERATOR_CODES), cableType: ct.code, diameterMm: ct.diameterMm, status: "in-service", reservationId: null });
        }
      }
    }
  };

  // In-service grid
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) addManhole(r, c);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS - 1; c++) {
      const hot = r === 2 && c >= 2 && c <= 4; // a congested corridor
      addDuct(nodeId(r, c), nodeId(r, c + 1), { bores: r % 2 === 0 ? 6 : 4, street: ewStreet(r), load: hot ? 0.82 : null });
    }
  }
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS - 1; r++) {
      if (c % 2 === 1 && rnd() < 0.35) continue; // some side streets have no ducts
      addDuct(nodeId(r, c), nodeId(r + 1, c), { bores: c % 3 === 0 ? 6 : 4, street: nsStreet(c), load: null });
    }
  }

  // Design-stage extension to the east (PLA) and construction to the north (PDA)
  const PRJ_DD = "CRA-PRJ-2026-021";
  const PRJ_CON = "CRA-PRJ-2026-014";
  const PRJ_DONE = "CRA-PRJ-2025-007";
  for (let r = 1; r <= 4; r++) addManhole(r, 8, "PLA", PRJ_DD);
  for (let r = 1; r <= 4; r++) addDuct(nodeId(r, 7), nodeId(r, 8), { bores: 6, lifecycle: "PLA", projectId: PRJ_DD, street: ewStreet(r) });
  for (let r = 1; r < 4; r++) addDuct(nodeId(r, 8), nodeId(r + 1, 8), { bores: 6, lifecycle: "PLA", projectId: PRJ_DD, street: nsStreet(8) });

  for (let c = 2; c <= 5; c++) addManhole(6, c, "PDA", PRJ_CON);
  for (let c = 2; c <= 5; c++) addDuct(nodeId(5, c), nodeId(6, c), { bores: 4, lifecycle: "PDA", projectId: PRJ_CON, street: nsStreet(c) });
  for (let c = 2; c < 5; c++) addDuct(nodeId(6, c), nodeId(6, c + 1), { bores: 6, lifecycle: "PDA", projectId: PRJ_CON, street: ewStreet(6) });

  // A few operational flags
  const blockedDuct = ducts.find((d) => d.fromMh === nodeId(4, 1) && d.toMh === nodeId(4, 2));
  if (blockedDuct) blockedDuct.blocked = true;
  const lockedDuct = ducts.find((d) => d.fromMh === nodeId(0, 5) && d.toMh === nodeId(0, 6));
  if (lockedDuct) lockedDuct.locked = true;
  const restricted = manholes.find((m) => m.assetId === nodeId(3, 3));
  if (restricted) restricted.restricted = true;

  const box = (c0, r0, c1, r1) => {
    const x0 = LON0 + c0 * DX - DX * 0.35;
    const y0 = LAT0 + r0 * DY - DY * 0.35;
    const x1 = LON0 + c1 * DX + DX * 0.35;
    const y1 = LAT0 + r1 * DY + DY * 0.35;
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  };
  const projects = [
    { projectId: PRJ_DD, name: "Lusail Link - East Extension", stage: "Design", workOrderId: "WO-2026-0021", consultant: "Ashghal - Roads Projects Dept.", ring: box(7.6, 1, 8, 4) },
    { projectId: PRJ_CON, name: "West Bay North Ducting Phase 3", stage: "Construction", workOrderId: "WO-2026-0014", consultant: "Ashghal - Al Jaber Engineering", ring: box(2, 5.6, 5, 6) },
    { projectId: PRJ_DONE, name: "West Bay Phase 2", stage: "In service", workOrderId: "WO-2025-0007", consultant: "Ashghal - Drainage Networks", ring: box(0, 0, 2, 2) },
  ];

  // Building blue plates and PIN parcels between the streets
  const buildings = [];
  let pin = 1;
  for (let r = 0; r < ROWS - 1; r++) {
    for (let c = 0; c < COLS - 1; c++) {
      if (rnd() < 0.45) continue;
      const lon = LON0 + (c + 0.5) * DX + jitter() * 0.5;
      const lat = LAT0 + (r + 0.5) * DY + jitter() * 0.5;
      const zone = zoneFor(c);
      buildings.push({
        buildingNo: 10 + Math.floor(rnd() * 90),
        streetNo: 820 + r * 2,
        zone,
        pin: `${zone}${String(100 + pin++).padStart(5, "0")}`,
        name: pick(["Office tower", "Residential tower", "Hotel", "Ministry annex", "Retail podium", "Mosque", "School"]),
        coords: [lon, lat],
      });
    }
  }

  return { manholes, ducts, projects, buildings };
}

export const SEED_USERS = [
  { id: "u-ooredoo-admin", name: "Fatima Al-Kuwari", role: "OPERATOR_ADMIN", operator: "OOREDOO", email: "f.alkuwari@ooredoo.qa", active: true },
  { id: "u-ooredoo-user", name: "Rahul Menon", role: "OPERATOR_USER", operator: "OOREDOO", email: "r.menon@ooredoo.qa", active: true },
  { id: "u-vodafone-user", name: "Sara Haddad", role: "OPERATOR_USER", operator: "VODAFONE", email: "s.haddad@vodafone.qa", active: true },
  { id: "u-qnbn-admin", name: "Omar Al-Marri", role: "OPERATOR_ADMIN", operator: "QNBN", email: "o.almarri@qnbn.qa", active: true },
  { id: "u-ashghal", name: "Khalid Nasser", role: "EXTERNAL_STAKEHOLDER", organisation: "Al Jaber Engineering", email: "k.nasser@consultant.qa", active: true },
  { id: "u-cra-reviewer", name: "Aisha Al-Sulaiti", role: "CRA_REVIEWER", email: "a.alsulaiti@cra.gov.qa", active: true },
  { id: "u-cra-reviewer2", name: "Mohammed Ibrahim", role: "CRA_REVIEWER", email: "m.ibrahim@cra.gov.qa", active: true },
  { id: "u-cra-supervisor", name: "Noora Al-Mansoori", role: "CRA_SUPERVISOR", email: "n.almansoori@cra.gov.qa", active: true },
  { id: "u-cra-admin", name: "Hassan Al-Emadi", role: "CRA_ADMIN", email: "h.alemadi@cra.gov.qa", active: true },
  { id: "u-cra-inspector", name: "Joseph Thomas", role: "CRA_INSPECTOR", email: "j.thomas@cra.gov.qa", active: true },
];

export const EMAIL_TEMPLATES = {
  SUBMITTED: { subject: "CRA DMS: request {id} received", body: "Dear {operator},\n\nWe have received request {id}. CRA will review it within {sla} working days.\n\nCRA Duct Management" },
  APPROVED: { subject: "CRA DMS: request {id} approved", body: "Dear {operator},\n\nRequest {id} has been approved. {extra}\n\nRemarks: {remarks}\n\nCRA Duct Management" },
  REJECTED: { subject: "CRA DMS: request {id} rejected", body: "Dear {operator},\n\nRequest {id} has been rejected.\n\nReason: {remarks}\n\nYou may correct the request and submit a new one.\n\nCRA Duct Management" },
  REVISION_REQUIRED: { subject: "CRA DMS: changes needed on {id}", body: "Dear {operator},\n\nPlease revise request {id}.\n\nInstructions: {remarks}\n\nCRA Duct Management" },
  EXTENSION: { subject: "CRA DMS: extension decision for {id}", body: "Dear {operator},\n\nYour modification/extension request for {id} was {decision}.\n\n{remarks}\n\nCRA Duct Management" },
  SLA: { subject: "CRA DMS: review SLA breached", body: "One or more requests have passed the CRA review deadline. Open the review queue to act on them.\n\nCRA Duct Management" },
  IN_SERVICE: { subject: "CRA DMS: {id} confirmed in service", body: "Dear {operator},\n\nCRA has verified the completion notice for {id}. The cables are now recorded as in service.\n\nCRA Duct Management" },
};
