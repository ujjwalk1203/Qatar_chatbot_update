// Business rules for operator requests: validation of duct reservations and
// manhole access requests, request ID generation, SLA timers and expiry.

import { OPERATORS, BLOCKS_MANHOLE_DATES } from "./constants.js";
import { allocateCables, expandCables } from "./capacity.js";
import { checkContiguity, indexNetwork } from "./network.js";
import { addDays, addMonths, addWorkingDays, rangesOverlap, startOfDay, toISODate, relativeHours } from "./dates.js";

// ---------- IDs ----------
// Reservation IDs carry the operator prefix (O, V, Q) as in the existing system.
export function makeRequestId(kind, operatorCode, year, seq) {
  const prefix = OPERATORS[operatorCode]?.prefix ?? "X";
  const k = kind === "DUCT_RESERVATION" ? "DR" : "MA";
  return `${prefix}-${k}-${year}-${String(seq).padStart(5, "0")}`;
}

// ---------- Duct reservation ----------
/**
 * Validate a duct space / splice reservation before submission.
 * @param input { ductIds, manholeIds, cableType, cableCount, spliceType, spliceCount }
 * @returns { ok, errors[], warnings[], capacity: { [ductId]: allocation }, routeManholes[] }
 */
export function validateReservation(input, ctx) {
  const { network, rules, requestsById, maintenance, now = new Date() } = ctx;
  const errors = [];
  const warnings = [];
  const { mh, duct } = indexNetwork(network);
  const ducts = (input.ductIds || []).map((id) => duct[id]).filter(Boolean);
  const selectedManholes = (input.manholeIds || []).map((id) => mh[id]).filter(Boolean);

  if (maintenance?.active && new Date(maintenance.start) <= now && now <= new Date(maintenance.end)) {
    errors.push(`Submissions are paused for system maintenance until ${new Date(maintenance.end).toLocaleString("en-GB")}.`);
  }
  if (ducts.length === 0 && selectedManholes.length === 0) {
    errors.push("Select the duct spans (and manholes for splices) on the map first.");
  }

  // Route must be contiguous
  let routeManholes = [];
  if (ducts.length) {
    const c = checkContiguity(ducts);
    routeManholes = c.manholes;
    if (!c.ok) errors.push(c.reason);
  }
  const allManholes = [...new Set([...routeManholes, ...selectedManholes.map((m) => m.assetId)])];
  if (allManholes.length > rules.maxManholesPerRequest) {
    errors.push(`A request can include at most ${rules.maxManholesPerRequest} manholes (this one has ${allManholes.length}).`);
  }

  // Assets must be handed over (In Place) and not blocked/locked
  for (const d of ducts) {
    if (d.lifecycle !== "IPL") errors.push(`${d.assetId} is still in ${d.lifecycle === "PLA" ? "design" : "construction"} - requests open after as-built handover.`);
    if (d.blocked) errors.push(`${d.assetId} is reported blocked.`);
    if (d.locked) errors.push(`${d.assetId} is locked by CRA.`);
  }
  for (const id of allManholes) {
    const m = mh[id];
    if (!m) continue;
    if (m.lifecycle !== "IPL") errors.push(`${id} is still in ${m.lifecycle === "PLA" ? "design" : "construction"}.`);
    if (m.locked) errors.push(`${id} is locked by CRA.`);
  }

  // Cable and splice details
  const count = Number(input.cableCount);
  if (ducts.length) {
    if (!input.cableType) errors.push("Choose a cable type.");
    if (!Number.isInteger(count) || count < 1) errors.push("Enter the number of cables (at least 1).");
    else if (count > rules.maxCablesPerRequest) errors.push(`At most ${rules.maxCablesPerRequest} cables per request.`);
  }
  if (selectedManholes.length) {
    if (!input.spliceType) errors.push("Choose a splice type for the selected manholes.");
    const sc = Number(input.spliceCount);
    if (!Number.isInteger(sc) || sc < 0) errors.push("Enter the planned splice count (0 or more).");
  }

  // Capacity per span
  const capacity = {};
  if (ducts.length && input.cableType && count >= 1 && count <= rules.maxCablesPerRequest) {
    const cables = expandCables(rules.cableTypes, input.cableType, count);
    for (const d of ducts) {
      const alloc = allocateCables(d, cables, rules.allowedUtilizationPct, requestsById);
      capacity[d.assetId] = alloc;
      if (!alloc.ok) {
        errors.push(
          `${d.assetId}: not enough space for ${count} × ${input.cableType} within the ${rules.allowedUtilizationPct}% limit (${alloc.failures.length} cable(s) do not fit).`
        );
      } else {
        const peak = Math.max(...Object.values(alloc.after));
        if (peak > rules.allowedUtilizationPct - 10) warnings.push(`${d.assetId} will be at ${peak.toFixed(0)}% in its fullest bore.`);
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, capacity, routeManholes: allManholes };
}

// ---------- Manhole access ----------
/**
 * @param input { manholeIds, rows: { [mhId]: { start, end } }, start, end, purpose, reservationId, contractor }
 */
export function validateAccessRequest(input, ctx) {
  const { network, rules, requests, operator, maintenance, now = new Date() } = ctx;
  const errors = [];
  const warnings = [];
  const conflicts = [];
  const { mh } = indexNetwork(network);
  const ids = input.manholeIds || [];

  if (maintenance?.active && new Date(maintenance.start) <= now && now <= new Date(maintenance.end)) {
    errors.push("Submissions are paused for system maintenance.");
  }
  if (ids.length === 0) errors.push("Select at least one manhole or joint box on the map.");
  if (ids.length > rules.maxManholesPerRequest) errors.push(`At most ${rules.maxManholesPerRequest} manholes per request.`);

  const purpose = rules.accessPurposes.find((p) => p.code === input.purpose);
  if (!purpose) errors.push("Choose the purpose of access.");
  if (!input.contractor?.trim()) errors.push("Enter the contractor carrying out the work.");

  // Linked reservation for installation / splicing
  if (purpose?.requiresReservation) {
    if (!input.reservationId) {
      errors.push(`${purpose.label} needs an approved duct reservation ID.`);
    } else {
      const r = requests.find((x) => x.id === input.reservationId);
      if (!r || r.type !== "DUCT_RESERVATION" || r.operator !== operator) errors.push(`Reservation ${input.reservationId} was not found for your organisation.`);
      else if (r.status !== "RESERVED") errors.push(`Reservation ${input.reservationId} is ${r.status.toLowerCase().replace("_", " ")} - only reserved (approved) reservations can be used.`);
      else {
        const onRoute = new Set(r.routeManholes || []);
        const off = ids.filter((id) => !onRoute.has(id));
        if (off.length) warnings.push(`${off.join(", ")} ${off.length === 1 ? "is" : "are"} not on the route of ${r.id}.`);
      }
    }
  }

  const today = startOfDay(now);
  const earliest = addDays(today, rules.accessMinLeadDays);
  for (const id of ids) {
    const m = mh[id];
    const row = input.rows?.[id] || {};
    const start = row.start || input.start;
    const end = row.end || input.end;
    if (!m) continue;
    if (m.locked) errors.push(`${id} is locked by CRA.`);
    if (m.restricted) errors.push(`${id} is restricted - contact CRA before requesting access.`);
    if (m.lifecycle !== "IPL") errors.push(`${id} is not yet handed over (status ${m.lifecycle}).`);
    if (!start || !end) {
      errors.push(`${id}: enter start and end dates.`);
      continue;
    }
    const s = startOfDay(start);
    const e = startOfDay(end);
    if (e < s) errors.push(`${id}: end date is before the start date.`);
    if (s < earliest) errors.push(`${id}: start date must be on or after ${toISODate(earliest)} (${rules.accessMinLeadDays} days notice).`);
    const duration = Math.round((e - s) / 86400000) + 1;
    if (duration > rules.accessMaxDurationDays) errors.push(`${id}: ${duration} days requested; the maximum is ${rules.accessMaxDurationDays}.`);

    // Date conflicts with other live access requests on the same manhole
    for (const other of requests) {
      if (other.type !== "MANHOLE_ACCESS" || other.id === input.excludeId) continue;
      if (!BLOCKS_MANHOLE_DATES.includes(other.status)) continue;
      const w = other.windows?.find((x) => x.manholeId === id);
      if (w && rangesOverlap(s, e, w.start, w.end)) {
        conflicts.push({ manholeId: id, requestId: other.id, sameOperator: other.operator === operator, start: w.start, end: w.end });
      }
    }
  }
  for (const c of conflicts) {
    const who = c.sameOperator ? `your request ${c.requestId}` : "another operator's scheduled activity";
    errors.push(`${c.manholeId}: dates overlap ${who} (${toISODate(c.start)} to ${toISODate(c.end)}). Choose other dates.`);
  }

  return { ok: errors.length === 0, errors, warnings, conflicts };
}

// Suggest the first free window of the same length for a manhole
export function suggestFreeWindow(manholeId, lengthDays, fromDate, requests) {
  let s = startOfDay(fromDate);
  for (let i = 0; i < 120; i++) {
    const e = addDays(s, lengthDays - 1);
    const clash = requests.some(
      (r) =>
        r.type === "MANHOLE_ACCESS" &&
        BLOCKS_MANHOLE_DATES.includes(r.status) &&
        r.windows?.some((w) => w.manholeId === manholeId && rangesOverlap(s, e, w.start, w.end))
    );
    if (!clash) return { start: toISODate(s), end: toISODate(e) };
    s = addDays(s, 1);
  }
  return null;
}

// ---------- SLA & expiry ----------
export function reviewDueDate(submittedAt, rules) {
  return addWorkingDays(submittedAt, rules.slaReviewWorkingDays);
}

export function slaState(request, rules, now = new Date()) {
  let due = null;
  let kind = null;
  if (["SUBMITTED", "UNDER_REVIEW", "COMPLETION_NOTICE"].includes(request.status)) {
    due = request.reviewDueAt ? new Date(request.reviewDueAt) : reviewDueDate(request.submittedAt, rules);
    kind = "CRA review";
  } else if (request.status === "REVISION_REQUIRED") {
    due = addDays(request.statusChangedAt || request.submittedAt, rules.slaRevisionDays);
    kind = "Operator revision";
  } else if (request.status === "APPROVED" && request.type === "MANHOLE_ACCESS") {
    const lastEnd = request.windows?.reduce((m, w) => (w.end > m ? w.end : m), "") || null;
    if (lastEnd) {
      due = addDays(lastEnd, rules.slaPostWorkDays);
      kind = "Post-work submission";
    }
  }
  if (!due) return null;
  const hoursLeft = relativeHours(due, now);
  const state = hoursLeft < 0 ? "breached" : hoursLeft <= rules.slaWarningHours ? "due-soon" : "on-track";
  return { due, kind, hoursLeft, state };
}

export function reservationExpiry(reservedAt, rules, extensions = 0) {
  return addMonths(reservedAt, rules.reservationValidityMonths + extensions * rules.extensionMonths);
}

export function isExpired(request, now = new Date()) {
  return request.type === "DUCT_RESERVATION" && request.status === "RESERVED" && request.expiresAt && new Date(request.expiresAt) < now;
}
