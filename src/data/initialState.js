// Builds the demo state: sample network plus requests in every lifecycle
// stage, created through the same workflow functions the UI uses.

import { DEFAULT_RULES } from "../domain/constants.js";
import { addDays, toISODate } from "../domain/dates.js";
import { generateNetwork, SEED_USERS, EMAIL_TEMPLATES } from "./seed.js";
import * as wf from "../services/workflow.js";

export const SCHEMA_VERSION = 4; // 4: sample network moved onto land

export function createInitialState(now = new Date()) {
  const state = {
    schema: SCHEMA_VERSION,
    createdAt: now.toISOString(),
    rules: structuredClone(DEFAULT_RULES),
    users: structuredClone(SEED_USERS),
    network: generateNetwork(),
    requests: [],
    workOrders: [],
    inspections: [],
    blockages: [],
    audit: [],
    notifications: [],
    emails: [],
    broadcasts: [],
    imports: [],
    maintenance: { active: false, start: "", end: "", message: "" },
    emailTemplates: structuredClone(EMAIL_TEMPLATES),
    notificationSettings: {},
    seq: {},
  };
  seedActivity(state, now);
  wf.runScheduledJobs(state, now);
  return state;
}

const user = (s, id) => s.users.find((u) => u.id === id);
const ago = (now, days, hours = 0) => new Date(now.getTime() - days * 86400000 - hours * 3600000);
const mhId = (r, c) => `MH-${1000 + r * 10 + c}`;

function spans(s, path) {
  const ids = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = mhId(...path[i]);
    const b = mhId(...path[i + 1]);
    const d = s.network.ducts.find((x) => (x.fromMh === a && x.toMh === b) || (x.fromMh === b && x.toMh === a));
    if (d) ids.push(d.assetId);
  }
  return ids;
}

function safe(fn) {
  try {
    return fn();
  } catch (e) {
    console.warn("[seed]", e.message, e.details || "");
    return null;
  }
}

function seedActivity(s, now) {
  const oAdmin = user(s, "u-ooredoo-admin");
  const oUser = user(s, "u-ooredoo-user");
  const vUser = user(s, "u-vodafone-user");
  const qAdmin = user(s, "u-qnbn-admin");
  const rev = user(s, "u-cra-reviewer");
  const rev2 = user(s, "u-cra-reviewer2");
  const sup = user(s, "u-cra-supervisor");
  const ash = user(s, "u-ashghal");

  const reserve = (u, path, extra, at) =>
    safe(() => wf.submitReservation(s, u, { ductIds: spans(s, path), manholeIds: [], cableType: "SMF-48", cableCount: 2, ...extra, at: at.toISOString() }))?.id;

  // R7: an old reservation, installed and closed
  const r7 = reserve(oAdmin, [[2, 0], [3, 0]], { cableType: "SMF-96", internalRef: "OQ-FTTH-0112" }, ago(now, 320));
  if (r7) {
    wf.startReview(s, rev, r7, { at: ago(now, 318) });
    wf.decide(s, rev, r7, { decision: "APPROVE", remarks: "Capacity available as requested", at: ago(now, 318) });
    wf.submitCompletionNotice(s, oAdmin, r7, { completedOn: toISODate(ago(now, 250)), remarks: "Cables pulled and spliced", at: ago(now, 249) });
    wf.verifyCompletion(s, rev2, r7, { remarks: "As-built verified on site", at: ago(now, 245) });
    wf.closeRequest(s, rev2, r7, { remarks: "Work order closed", at: ago(now, 244) });
  }

  // R6: reserved long ago and never used -> expires on first load
  const r6 = reserve(qAdmin, [[5, 4], [5, 5]], { internalRef: "QNBN-BB-77" }, ago(now, 200));
  if (r6) {
    wf.startReview(s, rev2, r6, { at: ago(now, 199) });
    wf.decide(s, rev2, r6, { decision: "APPROVE", remarks: "Capacity available as requested", at: ago(now, 199) });
  }

  // R5: reserved ~5.7 months ago -> expiry warning
  const r5 = reserve(qAdmin, [[4, 3], [4, 4], [4, 5]], { cableType: "SMF-144", cableCount: 1, manholeIds: [mhId(4, 5)], spliceType: "BRANCH", spliceCount: 2, internalRef: "QNBN-GOV-14" }, ago(now, 174));
  if (r5) {
    wf.startReview(s, rev, r5, { at: ago(now, 173) });
    wf.decide(s, rev, r5, { decision: "APPROVE", remarks: "Capacity available as requested", at: ago(now, 172) });
  }

  // R1: active Ooredoo reservation with an approved access request on its route
  const r1 = reserve(oUser, [[1, 0], [1, 1], [1, 2], [1, 3]], { manholeIds: [mhId(1, 3)], spliceType: "STRAIGHT", spliceCount: 1, internalRef: "OQ-5G-WB-031" }, ago(now, 40));
  if (r1) {
    wf.startReview(s, rev, r1, { at: ago(now, 39) });
    wf.decide(s, rev, r1, { decision: "APPROVE", remarks: "Capacity available as requested", at: ago(now, 38) });
    const start = toISODate(addDays(now, 5));
    const end = toISODate(addDays(now, 8));
    const a1 = safe(() =>
      wf.submitAccessRequest(s, oUser, { manholeIds: [mhId(1, 1), mhId(1, 2)], start, end, purpose: "CABLE_INSTALL", reservationId: r1, contractor: "Gulf Fibre Contracting W.L.L.", contractorContact: "+974 4400 1122", remarks: "Night works 22:00-05:00", at: ago(now, 3).toISOString() })
    )?.id;
    if (a1) {
      wf.startReview(s, rev, a1, { at: ago(now, 2) });
      wf.decide(s, rev, a1, { decision: "APPROVE", remarks: "Approved - follow CRA safety plan", at: ago(now, 2) });
    }
  }

  // R8: Vodafone completion notice waiting for CRA verification
  const r8 = reserve(vUser, [[1, 4], [1, 5]], { cableType: "SMF-24", cableCount: 3, internalRef: "VF-ENT-2209" }, ago(now, 70));
  if (r8) {
    wf.startReview(s, rev2, r8, { at: ago(now, 68) });
    wf.decide(s, rev2, r8, { decision: "APPROVE", remarks: "Capacity available as requested", at: ago(now, 68) });
    wf.submitCompletionNotice(s, vUser, r8, { completedOn: toISODate(ago(now, 2)), remarks: "Installation complete, as-built attached", attachments: [{ name: "VF-ENT-2209_asbuilt.pdf", size: 1843200, type: "application/pdf" }], at: ago(now, 1) });
  }

  // R4: rejected
  const r4 = reserve(vUser, [[5, 0], [5, 1]], { cableType: "SMF-288", cableCount: 2 }, ago(now, 21));
  if (r4) {
    wf.startReview(s, rev, r4, { at: ago(now, 20) });
    wf.decide(s, rev, r4, { decision: "REJECT", remarks: "Supporting drawings missing or unclear", at: ago(now, 20) });
  }

  // R3: under review past its SLA
  const r3 = reserve(vUser, [[0, 1], [0, 2], [0, 3]], { cableType: "SMF-96", cableCount: 2, internalRef: "VF-MBH-0450" }, ago(now, 11));
  if (r3) wf.startReview(s, rev2, r3, { at: ago(now, 10) });

  // R9: returned for revision
  const r9 = reserve(oAdmin, [[3, 0], [3, 1]], { cableType: "SMF-48", cableCount: 4, internalRef: "OQ-FTTH-0190" }, ago(now, 5));
  if (r9) {
    wf.startReview(s, rev, r9, { at: ago(now, 4) });
    wf.decide(s, rev, r9, { decision: "REVISION", remarks: "Please extend the route to MH-1032 to reach the building entry", at: ago(now, 3) });
  }

  // R2: fresh submission
  reserve(oUser, [[3, 4], [3, 5], [3, 6]], { cableType: "SMF-48", cableCount: 2, manholeIds: [mhId(3, 6)], spliceType: "STRAIGHT", spliceCount: 2, internalRef: "OQ-5G-WB-044", comments: "Feeds the new small-cell cluster" }, ago(now, 0, 20));

  // Manhole access requests
  safe(() => wf.submitAccessRequest(s, qAdmin, { manholeIds: [mhId(4, 3)], start: toISODate(addDays(now, 6)), end: toISODate(addDays(now, 7)), purpose: "MAINTENANCE", contractor: "QNBN Field Ops", remarks: "Joint closure re-sealing", at: ago(now, 1).toISOString() }));
  const a3 = safe(() => wf.submitAccessRequest(s, vUser, { manholeIds: [mhId(2, 4)], start: toISODate(addDays(now, 3)), end: toISODate(addDays(now, 4)), purpose: "INSPECTION", contractor: "Vodafone Network Assurance", at: ago(now, 2).toISOString() }))?.id;
  if (a3) wf.startReview(s, sup, a3, { at: ago(now, 1) });

  // Blockage report waiting for CRA
  const blk = s.network.ducts.find((d) => d.fromMh === mhId(2, 5) && d.toMh === mhId(2, 6));
  if (blk) wf.reportBlockage(s, oUser, { assetIds: [blk.assetId], description: "Rodding failed at 35 m from MH-1025 - suspected collapsed bore", at: ago(now, 1).toISOString() });

  // Infrastructure work orders
  const dd = s.network.projects.find((p) => p.stage === "Design");
  const con = s.network.projects.find((p) => p.stage === "Construction");
  const done = s.network.projects.find((p) => p.stage === "In service");
  const assetsOf = (pid) => [...s.network.manholes.filter((m) => m.projectId === pid), ...s.network.ducts.filter((d) => d.projectId === pid)];
  s.workOrders.push(
    {
      id: dd.workOrderId, projectId: dd.projectId, name: dd.name, stage: "DD", version: `${dd.workOrderId.toLowerCase()}_design`, createdAt: ago(now, 12).toISOString(), createdBy: rev.name, consultant: dd.consultant,
      submissions: [{ id: "SUB-1", kind: "Detailed design DWG", fileName: "LSL-EXT-DD-Rev0.dwg", at: ago(now, 12).toISOString(), by: ash.name, report: wf.validateAssets(s, assetsOf(dd.projectId)) }],
      pendingUpdates: [], notes: [], history: [{ ts: ago(now, 12).toISOString(), stage: "DD", by: rev.name, note: "Design imported; assets Planned Add (PLA)" }],
    },
    {
      id: con.workOrderId, projectId: con.projectId, name: con.name, stage: "UNDER_CONSTRUCTION", version: `${con.workOrderId.toLowerCase()}_construction`, createdAt: ago(now, 90).toISOString(), createdBy: sup.name, consultant: con.consultant,
      submissions: [
        { id: "SUB-2", kind: "Detailed design DWG", fileName: "WBN-PH3-DD-Rev2.dwg", at: ago(now, 90).toISOString(), by: ash.name, report: wf.validateAssets(s, assetsOf(con.projectId)) },
        { id: "SUB-3", kind: "Construction drawing", fileName: "WBN-PH3-SHOP-Rev1.dwg", at: ago(now, 30).toISOString(), by: ash.name, report: null },
      ],
      pendingUpdates: [], notes: [],
      history: [
        { ts: ago(now, 90).toISOString(), stage: "DD", by: sup.name, note: "Design imported" },
        { ts: ago(now, 45).toISOString(), stage: "UNDER_CONSTRUCTION", by: sup.name, note: "Construction started; assets Pending Add (PDA)" },
      ],
    },
    {
      id: done.workOrderId, projectId: done.projectId, name: done.name, stage: "WO_COMPLETE", version: "default", createdAt: ago(now, 420).toISOString(), createdBy: sup.name, consultant: done.consultant,
      submissions: [{ id: "SUB-0", kind: "As-built", fileName: "WB-PH2-ASBUILT.zip", at: ago(now, 300).toISOString(), by: ash.name, report: null }],
      pendingUpdates: [], notes: [], archivedAt: ago(now, 290).toISOString(), asBuiltValidated: true,
      history: [{ ts: ago(now, 290).toISOString(), stage: "WO_COMPLETE", by: sup.name, note: "Handed over; assets In Place" }],
    }
  );
  s.seq.sub = 10; // seeded submissions use SUB-0..SUB-3
  const conAssets = assetsOf(con.projectId);
  wf.submitConstructionUpdate(s, ash, con.workOrderId, {
    fileName: "WBN-PH3-progress-wk38.dwg",
    progress: Object.fromEntries(conAssets.slice(0, 3).map((a) => [a.assetId, Math.min(100, a.progressPct + 25)])),
    notes: "Week 38 progress: trenching complete on Street 903, chambers cast",
  });

  // Field inspections
  const firstAccess = s.requests.find((r) => r.type === "MANHOLE_ACCESS" && r.status === "APPROVED");
  const ins = s.inspections.find((i) => i.requestId === firstAccess?.id);
  if (ins) wf.assignInspection(s, sup, ins.id, "u-cra-inspector");
  const r8req = s.requests.find((r) => r.id === r8);
  if (r8req) wf.createInspection(s, rev2, { requestId: r8, assetIds: r8req.ductIds, type: "As-built verification", assigneeId: "u-cra-inspector" });

  // Mark seed notifications older than a day as read so the bell starts clean
  for (const n of s.notifications) if (new Date(n.ts) < ago(now, 1)) n.readBy = s.users.map((u) => u.id);
}
