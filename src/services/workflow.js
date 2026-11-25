// Workflow engine of the prototype ("mock backend").
//
// Every function receives a mutable draft of the application state, the
// acting user and a payload, applies one business transaction and records it
// in the audit log. In production these transactions run on the server
// (workflow service + ArcGIS Utility Network edits in a branch version);
// the React UI calls them through services/api.js, so swapping the mock for
// real REST endpoints does not change the screens.

import { OPERATORS, ROLES, HOLDS_SPACE, STATUS, WO_STAGES } from "../domain/constants.js";
import { validateReservation, validateAccessRequest, makeRequestId, reviewDueDate, reservationExpiry, slaState } from "../domain/requests.js";
import { allocateCables, expandCables, boreUtilization } from "../domain/capacity.js";
import { indexNetwork, orderRoute } from "../domain/network.js";
import { addDays, toISODate } from "../domain/dates.js";
import { pathLengthMeters } from "../domain/geo.js";
import { EMAIL_TEMPLATES } from "../data/seed.js";

export class WorkflowError extends Error {
  constructor(message, details = []) {
    super(message);
    this.details = details;
  }
}

const nowOf = (p) => (p?.at ? new Date(p.at) : new Date());
const iso = (d) => new Date(d).toISOString();

// ---------- infrastructure ----------
export function nextSeq(draft, key) {
  draft.seq[key] = (draft.seq[key] || 0) + 1;
  return draft.seq[key];
}

export function audit(draft, user, action, entityType, entityId, details = "", at = new Date()) {
  draft.audit.push({
    id: `AUD-${String(nextSeq(draft, "audit")).padStart(6, "0")}`,
    ts: iso(at),
    userId: user?.id ?? "system",
    userName: user?.name ?? "System",
    role: user?.role ?? "SYSTEM",
    operator: user?.operator ?? null,
    action,
    entityType,
    entityId,
    details,
  });
}

export function notify(draft, { to, title, body = "", link = null, kind = "info" }, at = new Date()) {
  draft.notifications.push({ id: `N-${nextSeq(draft, "notif")}`, ts: iso(at), to, title, body, link, kind, readBy: [] });
}

function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? "").toString());
}

export function sendEmail(draft, templateKey, vars, toEmails, at = new Date()) {
  const t = draft.emailTemplates[templateKey] || EMAIL_TEMPLATES[templateKey];
  if (!t || draft.notificationSettings?.[templateKey] === false) return;
  draft.emails.push({
    id: `E-${nextSeq(draft, "email")}`,
    ts: iso(at),
    to: toEmails,
    subject: fill(t.subject, vars),
    body: fill(t.body, vars),
    template: templateKey,
  });
}

const operatorEmails = (draft, operator) => [
  OPERATORS[operator]?.email,
  ...draft.users.filter((u) => u.operator === operator && u.active).map((u) => u.email),
].filter(Boolean);

const craEmails = (draft, roles) => draft.users.filter((u) => roles.includes(u.role) && u.active).map((u) => u.email);

export const requestsById = (draft) => Object.fromEntries(draft.requests.map((r) => [r.id, r]));

function getRequest(draft, id) {
  const r = draft.requests.find((x) => x.id === id);
  if (!r) throw new WorkflowError(`Request ${id} was not found.`);
  return r;
}

function setStatus(draft, req, status, user, note, at) {
  const from = req.status;
  req.status = status;
  req.statusChangedAt = iso(at);
  req.history.push({ ts: iso(at), from, to: status, by: user?.name ?? "System", role: user?.role ?? "SYSTEM", note: note || "" });
}

function assertOwner(req, user) {
  if (req.operator !== user.operator) throw new WorkflowError("You can only act on your own organisation's requests.");
}

function assertNotLocked(req) {
  if (req.lockedBy) throw new WorkflowError(`Locked by CRA (${req.lockedBy.name}). The request cannot be changed while CRA is reviewing it.`);
}

// ---------- duct space held by requests ----------
function placeCables(draft, req, allocation) {
  const { duct } = indexNetwork(draft.network);
  for (const [ductId, alloc] of Object.entries(allocation)) {
    const d = duct[ductId];
    alloc.placements.forEach((p, i) => {
      const bore = d.bores.find((b) => b.id === p.boreId);
      const target = p.subductId ? bore.subducts.find((s) => s.id === p.subductId) : bore;
      target.cables.push({
        id: `C-${req.id}-${ductId}-${i + 1}`,
        operator: req.operator,
        cableType: p.cableType,
        diameterMm: p.diameterMm,
        status: "requested",
        reservationId: req.id,
      });
    });
  }
}

function forEachRequestCable(draft, reqId, fn) {
  for (const d of draft.network.ducts) {
    for (const b of d.bores) {
      for (const c of b.cables) if (c.reservationId === reqId) fn(c, b, d);
      for (const sd of b.subducts) for (const c of sd.cables) if (c.reservationId === reqId) fn(c, sd, d);
    }
  }
}

function releaseCables(draft, reqId) {
  for (const d of draft.network.ducts) {
    for (const b of d.bores) {
      b.cables = b.cables.filter((c) => c.reservationId !== reqId);
      for (const sd of b.subducts) sd.cables = sd.cables.filter((c) => c.reservationId !== reqId);
    }
  }
  for (const m of draft.network.manholes) m.splices = m.splices.filter((s) => s.reservationId !== reqId);
}

function setCableStatus(draft, reqId, status) {
  forEachRequestCable(draft, reqId, (c) => (c.status = status));
  for (const m of draft.network.manholes) for (const s of m.splices) if (s.reservationId === reqId) s.status = status;
}

// ---------- operator: submit ----------
export function submitReservation(draft, user, input) {
  const at = nowOf(input);
  if (!user?.operator) throw new WorkflowError("Only operator users can submit reservations.");
  const ctx = { network: draft.network, rules: draft.rules, requestsById: requestsById(draft), maintenance: draft.maintenance, now: at };
  const v = validateReservation(input, ctx);
  if (!v.ok) throw new WorkflowError("The reservation did not pass validation.", v.errors);

  const year = at.getFullYear();
  const id = makeRequestId("DUCT_RESERVATION", user.operator, year, nextSeq(draft, `DR-${user.operator}-${year}`));
  const { duct } = indexNetwork(draft.network);
  const route = orderRoute((input.ductIds || []).map((d) => duct[d]));
  const req = {
    id,
    type: "DUCT_RESERVATION",
    operator: user.operator,
    createdBy: user.id,
    createdByName: user.name,
    submittedAt: iso(at),
    statusChangedAt: iso(at),
    status: "SUBMITTED",
    ductIds: route.map((d) => d.assetId),
    manholeIds: input.manholeIds || [],
    routeManholes: v.routeManholes,
    lengthM: route.reduce((s, d) => s + d.lengthM, 0),
    cableType: input.cableType,
    cableCount: Number(input.cableCount),
    spliceType: input.spliceType || null,
    spliceCount: input.spliceCount === "" || input.spliceCount == null ? null : Number(input.spliceCount),
    internalRef: input.internalRef || "",
    comments: input.comments ? [{ ts: iso(at), by: user.name, role: user.role, text: input.comments }] : [],
    attachments: (input.attachments || []).map((f) => ({ ...f, uploadedAt: iso(at), uploadedBy: user.name, category: f.category || "Supporting" })),
    capacitySnapshot: Object.fromEntries(Object.entries(v.capacity).map(([k, a]) => [k, { before: a.before, after: a.after }])),
    reviewDueAt: iso(reviewDueDate(at, draft.rules)),
    history: [{ ts: iso(at), from: null, to: "SUBMITTED", by: user.name, role: user.role, note: "Request submitted" }],
    workOrderId: null,
    extensions: 0,
    lockedBy: null,
    assignedTo: null,
  };
  draft.requests.push(req);
  placeCables(draft, req, v.capacity);
  for (const mhId of req.manholeIds) {
    const m = draft.network.manholes.find((x) => x.assetId === mhId);
    if (m && req.spliceType) m.splices.push({ operator: req.operator, count: req.spliceCount ?? 0, type: req.spliceType, status: "requested", reservationId: id });
  }

  audit(draft, user, "SUBMIT", "Request", id, `${req.ductIds.length} spans, ${req.cableCount} x ${req.cableType}`, at);
  notify(draft, { to: { roles: ["CRA_REVIEWER", "CRA_SUPERVISOR"] }, title: `New duct reservation ${id}`, body: `${OPERATORS[req.operator].name} requested ${req.ductIds.length} span(s).`, link: `#/cra/review/${id}` }, at);
  notify(draft, { to: { operator: req.operator }, title: `Reservation ${id} submitted`, body: "CRA will review your request.", link: `#/operator/requests?id=${id}`, kind: "good" }, at);
  sendEmail(draft, "SUBMITTED", { id, operator: OPERATORS[req.operator].name, sla: draft.rules.slaReviewWorkingDays }, operatorEmails(draft, req.operator), at);
  return { id, warnings: v.warnings };
}

export function submitAccessRequest(draft, user, input) {
  const at = nowOf(input);
  if (!user?.operator) throw new WorkflowError("Only operator users can request manhole access.");
  const v = validateAccessRequest(input, { network: draft.network, rules: draft.rules, requests: draft.requests, operator: user.operator, maintenance: draft.maintenance, now: at });
  if (!v.ok) throw new WorkflowError("The access request did not pass validation.", v.errors);

  const year = at.getFullYear();
  const id = makeRequestId("MANHOLE_ACCESS", user.operator, year, nextSeq(draft, `MA-${user.operator}-${year}`));
  const purpose = draft.rules.accessPurposes.find((p) => p.code === input.purpose);
  const req = {
    id,
    type: "MANHOLE_ACCESS",
    operator: user.operator,
    createdBy: user.id,
    createdByName: user.name,
    submittedAt: iso(at),
    statusChangedAt: iso(at),
    status: "SUBMITTED",
    manholeIds: input.manholeIds,
    windows: input.manholeIds.map((m) => ({ manholeId: m, start: input.rows?.[m]?.start || input.start, end: input.rows?.[m]?.end || input.end })),
    purpose: input.purpose,
    purposeLabel: purpose?.label,
    reservationId: input.reservationId || null,
    contractor: input.contractor,
    contractorContact: input.contractorContact || "",
    internalRef: input.internalRef || "",
    comments: input.remarks ? [{ ts: iso(at), by: user.name, role: user.role, text: input.remarks }] : [],
    attachments: (input.attachments || []).map((f) => ({ ...f, uploadedAt: iso(at), uploadedBy: user.name, category: f.category || "Supporting" })),
    reviewDueAt: iso(reviewDueDate(at, draft.rules)),
    history: [{ ts: iso(at), from: null, to: "SUBMITTED", by: user.name, role: user.role, note: "Request submitted" }],
    workOrderId: `WO-MA-${year}-${String(nextSeq(draft, "wo-ma")).padStart(4, "0")}`,
    lockedBy: null,
    assignedTo: null,
  };
  draft.requests.push(req);
  audit(draft, user, "SUBMIT", "Request", id, `${req.manholeIds.length} manholes, ${req.purposeLabel}`, at);
  notify(draft, { to: { roles: ["CRA_REVIEWER", "CRA_SUPERVISOR"] }, title: `New manhole access request ${id}`, body: `${OPERATORS[req.operator].name}: ${req.purposeLabel}`, link: `#/cra/review/${id}` }, at);
  notify(draft, { to: { operator: req.operator }, title: `Access request ${id} submitted`, link: `#/operator/requests?id=${id}`, kind: "good" }, at);
  sendEmail(draft, "SUBMITTED", { id, operator: OPERATORS[req.operator].name, sla: draft.rules.slaReviewWorkingDays }, operatorEmails(draft, req.operator), at);
  return { id, warnings: v.warnings };
}

// Operator revises a request returned by CRA, then resubmits it
export function resubmitRequest(draft, user, id, input) {
  const at = nowOf(input);
  const req = getRequest(draft, id);
  assertOwner(req, user);
  if (req.status !== "REVISION_REQUIRED") throw new WorkflowError("Only requests marked 'Revision required' can be resubmitted.");

  if (req.type === "DUCT_RESERVATION") {
    releaseCables(draft, id);
    const v = validateReservation(input, { network: draft.network, rules: draft.rules, requestsById: requestsById(draft), maintenance: draft.maintenance, now: at });
    if (!v.ok) {
      // put the old hold back so the operator does not lose its place in the queue
      const old = validateReservation(
        { ductIds: req.ductIds, manholeIds: req.manholeIds, cableType: req.cableType, cableCount: req.cableCount, spliceType: req.spliceType, spliceCount: req.spliceCount },
        { network: draft.network, rules: draft.rules, requestsById: requestsById(draft), now: at }
      );
      if (old.ok) placeCables(draft, req, old.capacity);
      throw new WorkflowError("The revised reservation did not pass validation.", v.errors);
    }
    const { duct } = indexNetwork(draft.network);
    const route = orderRoute(input.ductIds.map((d) => duct[d]));
    Object.assign(req, {
      ductIds: route.map((d) => d.assetId),
      manholeIds: input.manholeIds || [],
      routeManholes: v.routeManholes,
      lengthM: route.reduce((s, d) => s + d.lengthM, 0),
      cableType: input.cableType,
      cableCount: Number(input.cableCount),
      spliceType: input.spliceType || null,
      spliceCount: input.spliceCount === "" || input.spliceCount == null ? null : Number(input.spliceCount),
      capacitySnapshot: Object.fromEntries(Object.entries(v.capacity).map(([k, a]) => [k, { before: a.before, after: a.after }])),
    });
    placeCables(draft, req, v.capacity);
  } else {
    const v = validateAccessRequest({ ...input, excludeId: id }, { network: draft.network, rules: draft.rules, requests: draft.requests, operator: user.operator, now: at });
    if (!v.ok) throw new WorkflowError("The revised access request did not pass validation.", v.errors);
    Object.assign(req, {
      manholeIds: input.manholeIds,
      windows: input.manholeIds.map((m) => ({ manholeId: m, start: input.rows?.[m]?.start || input.start, end: input.rows?.[m]?.end || input.end })),
      purpose: input.purpose,
      reservationId: input.reservationId || null,
      contractor: input.contractor,
    });
  }
  if (input.comments) req.comments.push({ ts: iso(at), by: user.name, role: user.role, text: input.comments });
  req.reviewDueAt = iso(reviewDueDate(at, draft.rules));
  setStatus(draft, req, "SUBMITTED", user, "Revised and resubmitted", at);
  audit(draft, user, "RESUBMIT", "Request", id, "", at);
  notify(draft, { to: { userId: req.assignedTo?.id, roles: req.assignedTo ? [] : ["CRA_REVIEWER"] }, title: `${id} resubmitted`, link: `#/cra/review/${id}` }, at);
}

export function cancelRequest(draft, user, id, payload = {}) {
  const at = nowOf(payload);
  const req = getRequest(draft, id);
  assertOwner(req, user);
  assertNotLocked(req);
  if (!["SUBMITTED", "REVISION_REQUIRED"].includes(req.status)) throw new WorkflowError("Only requests that are not yet decided can be cancelled.");
  releaseCables(draft, id);
  setStatus(draft, req, "CANCELLED", user, payload.reason || "Cancelled by operator", at);
  audit(draft, user, "CANCEL", "Request", id, payload.reason || "", at);
}

// ---------- CRA review ----------
export function startReview(draft, user, id, payload = {}) {
  const at = nowOf(payload);
  const req = getRequest(draft, id);
  if (req.status === "SUBMITTED") setStatus(draft, req, "UNDER_REVIEW", user, "Review started", at);
  req.assignedTo = { id: user.id, name: user.name };
  req.lockedBy = { id: user.id, name: user.name, at: iso(at) };
  audit(draft, user, "START_REVIEW", "Request", id, "Assigned and locked", at);
  notify(draft, { to: { operator: req.operator }, title: `${id} is under CRA review`, body: "The request is locked while CRA reviews it.", link: `#/operator/requests?id=${id}` }, at);
}

export function setRequestLock(draft, user, id, locked, payload = {}) {
  const at = nowOf(payload);
  const req = getRequest(draft, id);
  req.lockedBy = locked ? { id: user.id, name: user.name, at: iso(at) } : null;
  audit(draft, user, locked ? "LOCK" : "UNLOCK", "Request", id, "", at);
}

// Re-check capacity at review time (rules may have changed since submission)
export function reviewChecks(state, id) {
  const req = state.requests.find((r) => r.id === id);
  if (!req) return null;
  const rules = state.rules;
  const issues = [];
  const byDuct = {};
  const byId = Object.fromEntries(state.requests.map((r) => [r.id, r]));
  if (req.type === "DUCT_RESERVATION") {
    const { duct } = indexNetwork(state.network);
    for (const dId of req.ductIds) {
      const d = duct[dId];
      if (!d) continue;
      const peak = Math.max(...d.bores.map((b) => boreUtilization(b, byId).pct));
      byDuct[dId] = peak;
      if (peak > rules.allowedUtilizationPct + 1e-9) issues.push(`${dId} would be at ${peak.toFixed(0)}% (limit ${rules.allowedUtilizationPct}%).`);
      if (d.blocked) issues.push(`${dId} is reported blocked.`);
      if (d.lifecycle !== "IPL") issues.push(`${dId} is not handed over (${d.lifecycle}).`);
    }
  } else {
    const v = validateAccessRequest(
      { manholeIds: req.manholeIds, rows: Object.fromEntries(req.windows.map((w) => [w.manholeId, w])), purpose: req.purpose, reservationId: req.reservationId, contractor: req.contractor, excludeId: req.id },
      { network: state.network, rules: { ...rules, accessMinLeadDays: -3650 }, requests: state.requests.filter((r) => r.id !== req.id), operator: req.operator }
    );
    issues.push(...v.errors);
  }
  return { ok: issues.length === 0, issues, byDuct };
}

/**
 * CRA decision on a request.
 * decision: APPROVE | REJECT | REVISION | RETURN | ESCALATE
 */
export function decide(draft, user, id, { decision, remarks, override, at: atIn }) {
  const at = atIn ? new Date(atIn) : new Date();
  const req = getRequest(draft, id);
  const rules = draft.rules;
  if (!["SUBMITTED", "UNDER_REVIEW"].includes(req.status)) throw new WorkflowError(`${id} is ${STATUS[req.status].label.toLowerCase()} and cannot be decided now.`);
  if (rules.mandatoryRemarks && !remarks?.trim() && decision !== "ESCALATE") throw new WorkflowError("Remarks are mandatory for every decision.");
  const opName = OPERATORS[req.operator].name;

  if (decision === "ESCALATE") {
    req.escalated = { at: iso(at), by: user.name, reason: remarks || "" };
    req.history.push({ ts: iso(at), from: req.status, to: req.status, by: user.name, role: user.role, note: `Escalated to supervisor: ${remarks || ""}` });
    audit(draft, user, "ESCALATE", "Request", id, remarks || "", at);
    notify(draft, { to: { roles: ["CRA_SUPERVISOR"] }, title: `${id} escalated`, body: remarks || "", link: `#/cra/review/${id}`, kind: "warning" }, at);
    return;
  }

  if (decision === "APPROVE") {
    const checks = reviewChecks(draft, id);
    if (!checks.ok) {
      const canOverride = ["CRA_SUPERVISOR", "CRA_ADMIN"].includes(user.role);
      if (!override?.justification?.trim() || !canOverride) {
        throw new WorkflowError(
          canOverride ? "This request breaks a CRA rule. Add an override justification to approve it." : "This request breaks a CRA rule. Only a CRA supervisor can override it - escalate instead.",
          checks.issues
        );
      }
      req.override = { by: user.name, role: user.role, at: iso(at), justification: override.justification, issues: checks.issues };
      audit(draft, user, "OVERRIDE", "Request", id, `${override.justification} | ${checks.issues.join("; ")}`, at);
      audit(draft, user, "OVERRIDE_SECOND_LOG", "Policy", id, "Supervisor override recorded (dual logging)", at);
    }
    if (rules.approvalLevels > 1 && user.role === "CRA_REVIEWER" && !req.firstApproval) {
      req.firstApproval = { by: user.name, at: iso(at), remarks };
      req.history.push({ ts: iso(at), from: req.status, to: req.status, by: user.name, role: user.role, note: `First-level approval: ${remarks}` });
      audit(draft, user, "APPROVE_L1", "Request", id, remarks, at);
      notify(draft, { to: { roles: ["CRA_SUPERVISOR"] }, title: `${id} awaits final approval`, link: `#/cra/review/${id}` }, at);
      return;
    }
    if (req.type === "DUCT_RESERVATION") {
      req.reservedAt = iso(at);
      req.expiresAt = iso(reservationExpiry(at, rules, req.extensions || 0));
      req.workOrderId = req.workOrderId || `WO-DR-${at.getFullYear()}-${String(nextSeq(draft, "wo-dr")).padStart(4, "0")}`;
      setCableStatus(draft, id, "reserved");
      setStatus(draft, req, "RESERVED", user, remarks, at);
      sendEmail(draft, "APPROVED", { id, operator: opName, remarks, extra: `Duct space is reserved until ${toISODate(req.expiresAt)} (${rules.reservationValidityMonths} months).` }, operatorEmails(draft, req.operator), at);
    } else {
      setStatus(draft, req, "APPROVED", user, remarks, at);
      sendEmail(draft, "APPROVED", { id, operator: opName, remarks, extra: "Work may proceed on the approved dates under CRA supervision." }, operatorEmails(draft, req.operator), at);
      // Default field task for each approved access request (tender 3.4)
      createInspection(draft, user, { requestId: id, assetIds: req.manholeIds, type: "Site supervision", dueDate: req.windows[0]?.start, at: iso(at) });
    }
    req.lockedBy = null;
    audit(draft, user, "APPROVE", "Request", id, remarks, at);
    notify(draft, { to: { operator: req.operator }, title: `${id} approved`, body: remarks, link: `#/operator/requests?id=${id}`, kind: "good" }, at);
    return;
  }

  if (decision === "REJECT") {
    releaseCables(draft, id);
    setStatus(draft, req, "REJECTED", user, remarks, at);
    req.lockedBy = null;
    audit(draft, user, "REJECT", "Request", id, remarks, at);
    notify(draft, { to: { operator: req.operator }, title: `${id} rejected`, body: remarks, link: `#/operator/requests?id=${id}`, kind: "critical" }, at);
    sendEmail(draft, "REJECTED", { id, operator: opName, remarks }, operatorEmails(draft, req.operator), at);
    return;
  }

  if (decision === "REVISION" || decision === "RETURN") {
    setStatus(draft, req, "REVISION_REQUIRED", user, (decision === "RETURN" ? "Returned to operator: " : "Modification requested: ") + remarks, at);
    req.lockedBy = null;
    audit(draft, user, decision === "RETURN" ? "RETURN" : "REQUEST_MODIFICATION", "Request", id, remarks, at);
    notify(draft, { to: { operator: req.operator }, title: `Changes needed on ${id}`, body: remarks, link: `#/operator/requests?id=${id}`, kind: "warning" }, at);
    sendEmail(draft, "REVISION_REQUIRED", { id, operator: opName, remarks }, operatorEmails(draft, req.operator), at);
    return;
  }
  throw new WorkflowError(`Unknown decision ${decision}`);
}

export function bulkAction(draft, user, ids, { action, remarks, assigneeId }) {
  const results = [];
  const assignee = draft.users.find((u) => u.id === assigneeId);
  for (const id of ids) {
    try {
      if (action === "START_REVIEW") startReview(draft, user, id);
      else if (action === "ASSIGN") {
        const r = getRequest(draft, id);
        r.assignedTo = { id: assignee.id, name: assignee.name };
        audit(draft, user, "ASSIGN", "Request", id, `Assigned to ${assignee.name}`);
        notify(draft, { to: { userId: assignee.id }, title: `${id} assigned to you`, link: `#/cra/review/${id}` });
      } else decide(draft, user, id, { decision: action, remarks });
      results.push({ id, ok: true });
    } catch (e) {
      results.push({ id, ok: false, message: e.message, details: e.details });
    }
  }
  audit(draft, user, "BULK", "Request", ids.join(","), `${action}: ${results.filter((r) => r.ok).length}/${ids.length} succeeded`);
  return results;
}

// ---------- post-approval (operator) ----------
export function submitCompletionNotice(draft, user, id, payload) {
  const at = nowOf(payload);
  const req = getRequest(draft, id);
  assertOwner(req, user);
  const allowed = req.type === "DUCT_RESERVATION" ? ["RESERVED"] : ["APPROVED"];
  if (!allowed.includes(req.status)) throw new WorkflowError("A completion notice can only be sent for approved requests.");
  if (!payload.completedOn) throw new WorkflowError("Enter the date the work was completed.");
  req.completion = { completedOn: payload.completedOn, remarks: payload.remarks || "", at: iso(at), by: user.name };
  for (const f of payload.attachments || []) req.attachments.push({ ...f, uploadedAt: iso(at), uploadedBy: user.name, category: "As-built" });
  setStatus(draft, req, "COMPLETION_NOTICE", user, payload.remarks || "Work completed - in-service notification", at);
  req.reviewDueAt = iso(reviewDueDate(at, draft.rules));
  audit(draft, user, "COMPLETION_NOTICE", "Request", id, payload.remarks || "", at);
  notify(draft, { to: { roles: ["CRA_REVIEWER", "CRA_SUPERVISOR"] }, title: `Completion notice for ${id}`, body: "Verify the as-built records and confirm in-service status.", link: `#/cra/review/${id}` }, at);
}

export function verifyCompletion(draft, user, id, { remarks, at: atIn }) {
  const at = atIn ? new Date(atIn) : new Date();
  const req = getRequest(draft, id);
  if (req.status !== "COMPLETION_NOTICE") throw new WorkflowError("There is no completion notice to verify.");
  if (draft.rules.mandatoryRemarks && !remarks?.trim()) throw new WorkflowError("Remarks are mandatory.");
  if (req.type === "DUCT_RESERVATION") {
    setCableStatus(draft, id, "in-service"); // "cable graphic creation" in the existing system
    setStatus(draft, req, "IN_SERVICE", user, remarks, at);
    sendEmail(draft, "IN_SERVICE", { id, operator: OPERATORS[req.operator].name }, operatorEmails(draft, req.operator), at);
  } else {
    setStatus(draft, req, "COMPLETED", user, remarks, at);
  }
  req.lockedBy = null;
  audit(draft, user, "VERIFY_COMPLETION", "Request", id, remarks, at);
  notify(draft, { to: { operator: req.operator }, title: `${id} confirmed ${req.type === "DUCT_RESERVATION" ? "in service" : "complete"}`, link: `#/operator/requests?id=${id}`, kind: "good" }, at);
}

export function closeRequest(draft, user, id, { remarks, at: atIn } = {}) {
  const at = atIn ? new Date(atIn) : new Date();
  const req = getRequest(draft, id);
  if (!["IN_SERVICE", "COMPLETED", "REJECTED", "EXPIRED"].includes(req.status)) throw new WorkflowError("Only completed, in-service, rejected or expired requests can be closed.");
  setStatus(draft, req, "CLOSED", user, remarks || "Work order closed", at);
  audit(draft, user, "CLOSE", "Request", id, remarks || "", at);
}

export function requestChange(draft, user, id, payload) {
  const at = nowOf(payload);
  const req = getRequest(draft, id);
  assertOwner(req, user);
  if (!["RESERVED", "APPROVED"].includes(req.status)) throw new WorkflowError("Modifications and extensions apply to approved requests.");
  if (req.pendingChange) throw new WorkflowError("A modification request is already waiting for CRA.");
  if (!payload.reason?.trim()) throw new WorkflowError("Explain why the change is needed.");
  if (payload.kind === "DATES" && (!payload.newEnd || new Date(payload.newEnd) < new Date(req.windows[0].start))) throw new WorkflowError("Enter a valid new end date.");
  req.pendingChange = { kind: payload.kind, reason: payload.reason, newEnd: payload.newEnd || null, at: iso(at), by: user.name };
  req.history.push({ ts: iso(at), from: req.status, to: req.status, by: user.name, role: user.role, note: `${payload.kind === "EXTENSION" ? "Extension" : "Modification"} requested: ${payload.reason}` });
  audit(draft, user, "REQUEST_CHANGE", "Request", id, `${payload.kind}: ${payload.reason}`, at);
  notify(draft, { to: { roles: ["CRA_REVIEWER", "CRA_SUPERVISOR"] }, title: `${payload.kind === "EXTENSION" ? "Extension" : "Change"} requested on ${id}`, body: payload.reason, link: `#/cra/review/${id}` }, at);
}

export function decideChange(draft, user, id, { approve, remarks, at: atIn }) {
  const at = atIn ? new Date(atIn) : new Date();
  const req = getRequest(draft, id);
  const ch = req.pendingChange;
  if (!ch) throw new WorkflowError("There is no pending change on this request.");
  if (draft.rules.mandatoryRemarks && !remarks?.trim()) throw new WorkflowError("Remarks are mandatory.");
  if (approve) {
    if (ch.kind === "EXTENSION" && req.type === "DUCT_RESERVATION") {
      req.extensions = (req.extensions || 0) + 1;
      req.expiresAt = iso(reservationExpiry(req.reservedAt, draft.rules, req.extensions));
    } else if (ch.kind === "DATES" && req.type === "MANHOLE_ACCESS") {
      req.windows = req.windows.map((w) => ({ ...w, end: ch.newEnd }));
    }
  }
  req.history.push({ ts: iso(at), from: req.status, to: req.status, by: user.name, role: user.role, note: `${approve ? "Change approved" : "Change declined"}: ${remarks}` });
  req.pendingChange = null;
  audit(draft, user, approve ? "APPROVE_CHANGE" : "DECLINE_CHANGE", "Request", id, remarks, at);
  notify(draft, { to: { operator: req.operator }, title: `Change on ${id} ${approve ? "approved" : "declined"}`, body: remarks, link: `#/operator/requests?id=${id}`, kind: approve ? "good" : "warning" }, at);
  sendEmail(draft, "EXTENSION", { id, operator: OPERATORS[req.operator].name, decision: approve ? "approved" : "declined", remarks }, operatorEmails(draft, req.operator), at);
}

export function reportBlockage(draft, user, payload) {
  const at = nowOf(payload);
  if (!payload.assetIds?.length) throw new WorkflowError("Select the blocked duct spans or manholes.");
  if (!payload.description?.trim()) throw new WorkflowError("Describe the blockage.");
  const id = `BLK-${at.getFullYear()}-${String(nextSeq(draft, "blk")).padStart(4, "0")}`;
  draft.blockages.push({ id, requestId: payload.requestId || null, operator: user.operator, assetIds: payload.assetIds, description: payload.description, reportedAt: iso(at), reportedBy: user.name, status: "OPEN", attachments: payload.attachments || [] });
  audit(draft, user, "REPORT_BLOCKAGE", "Blockage", id, payload.assetIds.join(", "), at);
  notify(draft, { to: { roles: ["CRA_REVIEWER", "CRA_SUPERVISOR"] }, title: `Blockage reported: ${payload.assetIds.join(", ")}`, body: payload.description, link: "#/cra/queue?tab=blockages", kind: "warning" }, at);
  return { id };
}

export function resolveBlockage(draft, user, id, { action, remarks }) {
  const b = draft.blockages.find((x) => x.id === id);
  if (!b) throw new WorkflowError("Blockage report not found.");
  const flag = action === "CONFIRM";
  for (const d of draft.network.ducts) if (b.assetIds.includes(d.assetId)) d.blocked = flag;
  b.status = action === "CONFIRM" ? "CONFIRMED" : "RESOLVED";
  b.resolution = remarks || "";
  audit(draft, user, `BLOCKAGE_${b.status}`, "Blockage", id, remarks || "");
  if (b.operator) notify(draft, { to: { operator: b.operator }, title: `Blockage ${id} ${b.status.toLowerCase()}`, body: remarks || "" });
}

export function addComment(draft, user, id, text) {
  const req = getRequest(draft, id);
  if (!text?.trim()) return;
  req.comments.push({ ts: iso(new Date()), by: user.name, role: user.role, text });
  audit(draft, user, "COMMENT", "Request", id, text.slice(0, 80));
  const to = user.operator ? { roles: ["CRA_REVIEWER"] } : { operator: req.operator };
  notify(draft, { to, title: `New message on ${id}`, body: text.slice(0, 120), link: user.operator ? `#/cra/review/${id}` : `#/operator/requests?id=${id}` });
}

export function addAttachment(draft, user, id, file) {
  const req = getRequest(draft, id);
  if (user.operator) assertOwner(req, user);
  const sameName = req.attachments.filter((a) => a.name === file.name).length;
  req.attachments.push({ ...file, version: sameName + 1, uploadedAt: iso(new Date()), uploadedBy: user.name });
  audit(draft, user, "ATTACH", "Request", id, `${file.name} (v${sameName + 1})`);
}

export function setAssetLock(draft, user, assetId, locked) {
  const a = draft.network.ducts.find((d) => d.assetId === assetId) || draft.network.manholes.find((m) => m.assetId === assetId);
  if (!a) throw new WorkflowError(`${assetId} not found.`);
  a.locked = locked;
  audit(draft, user, locked ? "LOCK_ASSET" : "UNLOCK_ASSET", "Asset", assetId, "");
}

// ---------- scheduled jobs (run on load / every minute) ----------
export function runScheduledJobs(draft, now = new Date()) {
  const rules = draft.rules;
  for (const req of draft.requests) {
    // 6-month utilisation rule: expire unused reservations and release space
    if (req.type === "DUCT_RESERVATION" && req.status === "RESERVED" && req.expiresAt) {
      const exp = new Date(req.expiresAt);
      if (exp < now) {
        releaseCables(draft, req.id);
        setStatus(draft, req, "EXPIRED", null, `Not used within ${rules.reservationValidityMonths} months - space released`, now);
        audit(draft, null, "EXPIRE", "Request", req.id, "Automatic expiry", now);
        notify(draft, { to: { operator: req.operator }, title: `${req.id} expired`, body: "The reserved duct space has been released.", link: `#/operator/requests?id=${req.id}`, kind: "serious" }, now);
      } else if (!req.expiryWarned && exp - now < 30 * 86400000) {
        req.expiryWarned = true;
        notify(draft, { to: { operator: req.operator }, title: `${req.id} expires on ${toISODate(exp)}`, body: "Install the cables or request an extension.", link: `#/operator/requests?id=${req.id}`, kind: "warning" }, now);
      }
    }
    // SLA escalation to supervisors
    const sla = slaState(req, rules, now);
    if (sla?.state === "breached" && sla.kind === "CRA review" && !req.slaEscalatedAt) {
      req.slaEscalatedAt = iso(now);
      audit(draft, null, "SLA_BREACH", "Request", req.id, `${sla.kind} overdue`, now);
      notify(draft, { to: { roles: ["CRA_SUPERVISOR"] }, title: `SLA breached: ${req.id}`, body: `${sla.kind} was due ${toISODate(sla.due)}.`, link: `#/cra/review/${req.id}`, kind: "critical" }, now);
      sendEmail(draft, "SLA", {}, craEmails(draft, ["CRA_SUPERVISOR"]), now);
    } else if (sla?.state === "due-soon" && sla.kind === "CRA review" && !req.slaRemindedAt) {
      req.slaRemindedAt = iso(now);
      notify(draft, { to: { userId: req.assignedTo?.id, roles: req.assignedTo ? [] : ["CRA_REVIEWER"] }, title: `${req.id} review due soon`, link: `#/cra/review/${req.id}`, kind: "warning" }, now);
    }
  }
}

// ---------- infrastructure lifecycle work orders (tender 3.2) ----------
const NAME_RULES = { MANHOLE: /^MH-\d{4}$/, DUCT: /^DS-\d{4}$/ };

function assetsOfProject(draft, projectId) {
  return [
    ...draft.network.manholes.filter((m) => m.projectId === projectId),
    ...draft.network.ducts.filter((d) => d.projectId === projectId),
  ];
}

export function validateAssets(draft, assets) {
  const checks = [];
  const ids = new Set(draft.network.manholes.map((m) => m.assetId));
  for (const a of assets) {
    if (!NAME_RULES[a.assetType].test(a.assetId)) checks.push({ assetId: a.assetId, check: "Naming convention", severity: "error", message: `Name does not match ${NAME_RULES[a.assetType]}` });
    if (a.assetType === "DUCT") {
      if (!ids.has(a.fromMh) || !ids.has(a.toMh)) checks.push({ assetId: a.assetId, check: "Connectivity", severity: "error", message: "Span end is not connected to a manhole" });
      if (!a.bores?.length) checks.push({ assetId: a.assetId, check: "Mandatory attributes", severity: "error", message: "Bore configuration missing" });
      if (a.lengthM < 5) checks.push({ assetId: a.assetId, check: "Geometry", severity: "error", message: "Zero-length or very short span" });
    } else {
      if (!a.size) checks.push({ assetId: a.assetId, check: "Mandatory attributes", severity: "warning", message: "Chamber size missing" });
      const connected = draft.network.ducts.some((d) => d.fromMh === a.assetId || d.toMh === a.assetId);
      if (!connected) checks.push({ assetId: a.assetId, check: "Connectivity", severity: "warning", message: "Manhole has no duct connected" });
    }
  }
  return {
    ranAt: iso(new Date()),
    total: assets.length,
    errors: checks.filter((c) => c.severity === "error").length,
    warnings: checks.filter((c) => c.severity === "warning").length,
    checks,
    categories: ["Mandatory attributes", "Geometry", "Connectivity", "Naming convention", "Duplicates"],
  };
}

// Design Import Tool: DWG -> Utility Network features (simulated conversion)
export function importDesign(draft, user, { name, fileName, consultant, at: atIn }) {
  const at = atIn ? new Date(atIn) : new Date();
  if (!fileName) throw new WorkflowError("Choose the DWG file to import.");
  if (!name?.trim()) throw new WorkflowError("Enter the project name.");
  const n = nextSeq(draft, "prj");
  const projectId = `CRA-PRJ-${at.getFullYear()}-${String(100 + n).padStart(3, "0")}`;
  const woId = `WO-${at.getFullYear()}-${String(100 + n).padStart(4, "0")}`;

  // Converted features: a short spur south of the existing network
  const anchor = draft.network.manholes.find((m) => m.assetId === `MH-${1000 + (n % 7)}`) || draft.network.manholes[0];
  const base = anchor.coords;
  const newMh = [];
  for (let i = 1; i <= 3; i++) {
    const id = `MH-${String(1900 + n * 10 + i)}`;
    newMh.push({
      assetId: id, assetType: "MANHOLE", mhType: "Manhole", size: i === 3 ? "" : "MH-4 (2.4 x 1.2 m)", zone: anchor.zone, street: `New road ${n}`,
      coords: [base[0] + (i % 2 ? 0.0002 : -0.0002), base[1] - i * 0.0012], lifecycle: "PLA", projectId, locked: false, restricted: false, splices: [], progressPct: 0,
    });
  }
  draft.network.manholes.push(...newMh);
  const chain = [anchor.assetId, ...newMh.map((m) => m.assetId)];
  for (let i = 0; i < chain.length - 1; i++) {
    const a = draft.network.manholes.find((m) => m.assetId === chain[i]);
    const b = draft.network.manholes.find((m) => m.assetId === chain[i + 1]);
    const id = `DS-${String(9000 + nextSeq(draft, "imported-duct")).padStart(4, "0")}`;
    draft.network.ducts.push({
      assetId: id, assetType: "DUCT", fromMh: a.assetId, toMh: b.assetId, coords: [a.coords, b.coords], lengthM: Math.round(pathLengthMeters([a.coords, b.coords])),
      ductClass: "6-way", bores: Array.from({ length: 6 }, (_, k) => ({ id: `Bore-${String(k + 1).padStart(2, "0")}`, diameterMm: 100, cables: [], subducts: [] })),
      zone: a.zone, street: `New road ${n}`, lifecycle: "PLA", projectId, blocked: false, locked: false, progressPct: 0,
    });
  }
  const assets = assetsOfProject(draft, projectId);
  const report = validateAssets(draft, assets);
  const xs = assets.flatMap((a) => (a.coords[0] instanceof Array ? a.coords : [a.coords]));
  const minX = Math.min(...xs.map((p) => p[0])) - 0.0004, maxX = Math.max(...xs.map((p) => p[0])) + 0.0004;
  const minY = Math.min(...xs.map((p) => p[1])) - 0.0004, maxY = Math.max(...xs.map((p) => p[1])) + 0.0004;
  draft.network.projects.push({ projectId, name, stage: "Design", workOrderId: woId, consultant: consultant || "Ashghal", ring: [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]] });
  draft.workOrders.push({
    id: woId, projectId, name, stage: "DD", version: `${woId.toLowerCase()}_design`, createdAt: iso(at), createdBy: user.name, consultant: consultant || "Ashghal",
    submissions: [{ id: `SUB-${nextSeq(draft, "sub")}`, kind: "Detailed design DWG", fileName, at: iso(at), by: user.name, report }],
    pendingUpdates: [], notes: [], history: [{ ts: iso(at), stage: "DD", by: user.name, note: "Design imported and validated; assets set to Planned Add (PLA)" }],
  });
  audit(draft, user, "IMPORT_DESIGN", "WorkOrder", woId, `${fileName}: ${assets.length} features, ${report.errors} errors, ${report.warnings} warnings`, at);
  return { woId, projectId, report };
}

export function submitConstructionUpdate(draft, user, woId, { fileName, progress, notes }) {
  const wo = draft.workOrders.find((w) => w.id === woId);
  if (!wo) throw new WorkflowError("Work order not found.");
  if (!["DD", "UNDER_CONSTRUCTION"].includes(wo.stage)) throw new WorkflowError("Construction updates are accepted during design and construction only.");
  const assets = assetsOfProject(draft, wo.projectId);
  const changes = [];
  for (const [assetId, pct] of Object.entries(progress || {})) {
    const a = assets.find((x) => x.assetId === assetId);
    if (a && Number(pct) !== a.progressPct) changes.push({ assetId, field: "progressPct", from: a.progressPct, to: Number(pct) });
  }
  if (!fileName && !changes.length) throw new WorkflowError("Upload a revised drawing or change at least one progress value.");
  const upd = { id: `UPD-${nextSeq(draft, "upd")}`, at: iso(new Date()), by: user.name, role: user.role, fileName: fileName || null, changes, notes: notes || "", status: "PENDING" };
  wo.pendingUpdates.push(upd);
  audit(draft, user, "SUBMIT_CONSTRUCTION_UPDATE", "WorkOrder", woId, `${changes.length} changes${fileName ? `, ${fileName}` : ""}`);
  notify(draft, { to: { roles: ["CRA_REVIEWER", "CRA_SUPERVISOR"] }, title: `Construction update on ${woId}`, body: `${changes.length} change(s) waiting for review.`, link: "#/cra/workorders" });
  return upd;
}

// Approve an update: edits move from the work-order version to DEFAULT
export function reviewConstructionUpdate(draft, user, woId, updId, approve, remarks) {
  const wo = draft.workOrders.find((w) => w.id === woId);
  const upd = wo?.pendingUpdates.find((u) => u.id === updId);
  if (!upd) throw new WorkflowError("Update not found.");
  upd.status = approve ? "POSTED" : "REJECTED";
  upd.reviewedBy = user.name;
  upd.remarks = remarks || "";
  if (approve) {
    const assets = assetsOfProject(draft, wo.projectId);
    for (const ch of upd.changes) {
      const a = assets.find((x) => x.assetId === ch.assetId);
      if (a) a[ch.field] = ch.to;
    }
    wo.history.push({ ts: iso(new Date()), stage: wo.stage, by: user.name, note: `Update ${updId} reconciled and posted to DEFAULT` });
  }
  audit(draft, user, approve ? "POST_UPDATE" : "REJECT_UPDATE", "WorkOrder", woId, `${updId} ${remarks || ""}`);
}

export function uploadAsBuilt(draft, user, woId, { fileName }) {
  const wo = draft.workOrders.find((w) => w.id === woId);
  if (!wo) throw new WorkflowError("Work order not found.");
  if (!fileName) throw new WorkflowError("Choose the as-built file (SHP or DWG).");
  const report = validateAssets(draft, assetsOfProject(draft, wo.projectId));
  wo.submissions.push({ id: `SUB-${nextSeq(draft, "sub")}`, kind: "As-built", fileName, at: iso(new Date()), by: user.name, report });
  wo.asBuiltValidated = report.errors === 0;
  audit(draft, user, "UPLOAD_ASBUILT", "WorkOrder", woId, `${fileName}: ${report.errors} errors`);
  return report;
}

export function transitionWorkOrder(draft, user, woId, toStage, remarks = "") {
  const wo = draft.workOrders.find((w) => w.id === woId);
  if (!wo) throw new WorkflowError("Work order not found.");
  const order = WO_STAGES.map((s) => s.code);
  if (order.indexOf(toStage) !== order.indexOf(wo.stage) + 1) throw new WorkflowError(`Cannot move from ${wo.stage} to ${toStage}.`);
  const assets = assetsOfProject(draft, wo.projectId);
  const project = draft.network.projects.find((p) => p.projectId === wo.projectId);
  if (toStage === "UNDER_CONSTRUCTION") {
    assets.forEach((a) => (a.lifecycle = "PDA"));
    if (project) project.stage = "Construction";
  }
  if (toStage === "CONSTRUCTION_COMPLETE") {
    if (!wo.asBuiltValidated) throw new WorkflowError("Upload and validate the as-built records first (no errors allowed).");
    assets.forEach((a) => (a.progressPct = 100));
    if (project) project.stage = "As-built";
  }
  if (toStage === "WO_COMPLETE") {
    assets.forEach((a) => (a.lifecycle = "IPL"));
    if (project) project.stage = "In service";
    wo.archivedAt = iso(new Date());
  }
  wo.stage = toStage;
  wo.history.push({ ts: iso(new Date()), stage: toStage, by: user.name, note: remarks });
  audit(draft, user, "WO_TRANSITION", "WorkOrder", woId, `${toStage} ${remarks}`);
  if (toStage === "WO_COMPLETE") {
    notify(draft, { to: { roles: ["OPERATOR_ADMIN", "OPERATOR_USER"] }, title: `New ducts available: ${project?.name ?? woId}`, body: "The spans are now In Place and open for reservations.", link: "#/operator/map" });
  }
}

// ---------- inspections (tender 3.4.7, 3.9) ----------
export function createInspection(draft, user, { requestId, assetIds, type, dueDate, assigneeId, at }) {
  const ts = at ? new Date(at) : new Date();
  const assignee = draft.users.find((u) => u.id === assigneeId);
  const id = `INS-${ts.getFullYear()}-${String(nextSeq(draft, "ins")).padStart(4, "0")}`;
  draft.inspections.push({
    id, requestId: requestId || null, assetIds: assetIds || [], type: type || "Site inspection", dueDate: dueDate || toISODate(addDays(ts, 3)),
    assignee: assignee ? { id: assignee.id, name: assignee.name } : null, status: assignee ? "ASSIGNED" : "UNASSIGNED", createdAt: iso(ts), createdBy: user?.name ?? "System",
    outcome: null, findings: [], remarks: "",
  });
  audit(draft, user, "CREATE_INSPECTION", "Inspection", id, requestId || "", ts);
  if (assignee) notify(draft, { to: { userId: assignee.id }, title: `Inspection ${id} assigned to you`, link: "#/cra/inspections" }, ts);
  return id;
}

export function assignInspection(draft, user, id, assigneeId) {
  const ins = draft.inspections.find((x) => x.id === id);
  const a = draft.users.find((u) => u.id === assigneeId);
  if (!ins || !a) throw new WorkflowError("Inspection or inspector not found.");
  ins.assignee = { id: a.id, name: a.name };
  ins.status = "ASSIGNED";
  audit(draft, user, "ASSIGN_INSPECTION", "Inspection", id, a.name);
  notify(draft, { to: { userId: a.id }, title: `Inspection ${id} assigned to you`, link: "#/cra/inspections" });
}

export function recordInspection(draft, user, id, { outcome, findings, remarks }) {
  const ins = draft.inspections.find((x) => x.id === id);
  if (!ins) throw new WorkflowError("Inspection not found.");
  if (!outcome) throw new WorkflowError("Choose the inspection outcome.");
  if (outcome === "NON_COMPLIANT" && !findings?.length) throw new WorkflowError("Add at least one snag for a non-compliant result.");
  ins.outcome = outcome;
  ins.findings = findings || [];
  ins.remarks = remarks || "";
  ins.inspectedAt = iso(new Date());
  ins.inspectedBy = user.name;
  ins.status = outcome === "NON_COMPLIANT" ? "CORRECTIVE_ACTION" : "CLOSED";
  audit(draft, user, "RECORD_INSPECTION", "Inspection", id, `${outcome}, ${ins.findings.length} snags`);
  const req = draft.requests.find((r) => r.id === ins.requestId);
  if (req && outcome === "NON_COMPLIANT") {
    notify(draft, { to: { operator: req.operator }, title: `Snags raised on ${req.id}`, body: ins.findings.map((f) => f.description).join("; "), link: `#/operator/requests?id=${req.id}`, kind: "critical" });
    req.history.push({ ts: iso(new Date()), from: req.status, to: req.status, by: user.name, role: user.role, note: `Inspection ${id}: non-compliant - corrective action required` });
  }
}

export function closeInspection(draft, user, id, remarks) {
  const ins = draft.inspections.find((x) => x.id === id);
  ins.status = "CLOSED";
  ins.remarks = [ins.remarks, remarks].filter(Boolean).join(" | ");
  audit(draft, user, "CLOSE_INSPECTION", "Inspection", id, remarks || "");
}

// ---------- administration (tender 3.5) ----------
export function saveRules(draft, user, rules) {
  const changed = Object.keys(rules).filter((k) => JSON.stringify(rules[k]) !== JSON.stringify(draft.rules[k]));
  draft.rules = { ...draft.rules, ...rules };
  audit(draft, user, "UPDATE_RULES", "Configuration", "rules", changed.join(", "));
}

export function saveUser(draft, user, u) {
  if (!u.name?.trim() || !u.email?.trim() || !ROLES[u.role]) throw new WorkflowError("Name, e-mail and role are required.");
  if (ROLES[u.role].portal === "operator" && !u.operator) throw new WorkflowError("Choose the operator organisation.");
  const email = u.email.trim().toLowerCase();
  if (draft.users.some((x) => x.id !== u.id && x.email.toLowerCase() === email)) throw new WorkflowError("Another user already has this e-mail address.");
  const existing = draft.users.find((x) => x.id === u.id);
  let saved;
  if (existing) saved = Object.assign(existing, u, { email });
  else {
    // New accounts have no password until the user sets one with the e-mailed code
    saved = { ...u, email, id: u.id || `u-${nextSeq(draft, "user")}`, active: true, mustSetPassword: true };
    draft.users.push(saved);
  }
  audit(draft, user, existing ? "UPDATE_USER" : "CREATE_USER", "User", email, `${u.role}${u.operator ? ` / ${u.operator}` : ""}`);
  return { ...saved, created: !existing };
}

// Security e-mails from the authentication service (codes are never stored here)
export function recordEmail(draft, { to, subject, body, template }) {
  draft.emails.push({ id: `E-${nextSeq(draft, "email")}`, ts: iso(new Date()), to, subject, body, template });
}

export function markPasswordSet(draft, userId) {
  const u = draft.users.find((x) => x.id === userId);
  if (u) delete u.mustSetPassword;
}

export function setUserActive(draft, user, userId, active) {
  const u = draft.users.find((x) => x.id === userId);
  u.active = active;
  audit(draft, user, active ? "ACTIVATE_USER" : "SUSPEND_USER", "User", u.email, "");
}

export function resetUserPassword(draft, user, userId) {
  const u = draft.users.find((x) => x.id === userId);
  audit(draft, user, "RESET_PASSWORD", "User", u.email, "Reset link sent");
  draft.emails.push({ id: `E-${nextSeq(draft, "email")}`, ts: iso(new Date()), to: [u.email], subject: "CRA DMS: reset your password", body: "Use the link to set a new password.", template: "RESET" });
}

export function broadcast(draft, user, { message, audience }) {
  if (!message?.trim()) throw new WorkflowError("Write the message to send.");
  const to = audience === "ALL_OPERATORS" ? { roles: ["OPERATOR_ADMIN", "OPERATOR_USER"] } : audience === "CRA" ? { roles: Object.keys(ROLES).filter((r) => r.startsWith("CRA")) } : { operator: audience };
  notify(draft, { to, title: "Message from CRA", body: message, kind: "broadcast" });
  draft.broadcasts.push({ ts: iso(new Date()), by: user.name, audience, message });
  audit(draft, user, "BROADCAST", "Notification", audience, message.slice(0, 80));
}

export function setMaintenance(draft, user, m) {
  draft.maintenance = m;
  audit(draft, user, "MAINTENANCE_WINDOW", "Configuration", "maintenance", m.active ? `${m.start} to ${m.end}` : "cleared");
  if (m.active) notify(draft, { to: { roles: ["OPERATOR_ADMIN", "OPERATOR_USER"] }, title: "Planned maintenance", body: `${m.message || "The DMS will be unavailable"} (${new Date(m.start).toLocaleString("en-GB")} - ${new Date(m.end).toLocaleString("en-GB")})`, kind: "warning" });
}

export function saveTemplates(draft, user, templates, settings) {
  draft.emailTemplates = templates;
  draft.notificationSettings = settings;
  audit(draft, user, "UPDATE_TEMPLATES", "Configuration", "email", Object.keys(templates).join(", "));
}

// Data Import Tool (tender 3.6) - validation report for a submitted dataset
export function runDataImport(draft, user, { fileName, format }) {
  if (!fileName) throw new WorkflowError("Choose a file.");
  const ext = fileName.split(".").pop().toLowerCase();
  const allowed = { DWG: ["dwg"], DGN: ["dgn"], SHP: ["zip", "shp"], GDB: ["zip", "gdb"] };
  if (!allowed[format]?.includes(ext)) throw new WorkflowError(`A ${format} import expects ${allowed[format].map((e) => "." + e).join(" or ")} files.`);
  const id = `IMP-${String(nextSeq(draft, "imp")).padStart(4, "0")}`;
  // Simulated result: production runs ArcPy / Data Interoperability on the server
  const h = [...fileName].reduce((s, c) => s + c.charCodeAt(0), 0);
  const features = 40 + (h % 60);
  const result = {
    id, fileName, format, at: iso(new Date()), by: user.name, features,
    checks: [
      { check: "Topology (dangles, overlaps)", issues: h % 4, autoFixed: h % 3 },
      { check: "Connectivity to existing network", issues: h % 2, autoFixed: 0 },
      { check: "Duplicate records", issues: h % 5 === 0 ? 2 : 0, autoFixed: h % 5 === 0 ? 2 : 0 },
      { check: "Mandatory attributes", issues: (h >> 2) % 3, autoFixed: 0 },
      { check: "AI anomaly scan (misaligned segments, gaps)", issues: (h >> 3) % 2, autoFixed: 0 },
    ],
  };
  result.status = result.checks.some((c) => c.issues - c.autoFixed > 0) ? "Needs correction" : "Ready to load";
  draft.imports.unshift(result);
  audit(draft, user, "DATA_IMPORT", "Import", id, `${fileName} (${format}) - ${result.status}`);
  return result;
}

export { HOLDS_SPACE };
