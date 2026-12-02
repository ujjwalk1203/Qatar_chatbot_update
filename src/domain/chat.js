// Natural-language assistant (tender 3.4.8).
//
// parseQuery() turns a question into a structured intent; answerQuery() runs
// it against the data the user is allowed to see. In production the parsing
// step is done by a language model behind VITE_CHATBOT_ENDPOINT (which must
// return the same structure); the execution step stays here so role-based
// access and operator data isolation are always enforced by the app.

import { OPERATORS, STATUS } from "./constants.js";
import { visibleRequests, isCra } from "./permissions.js";
import { ductUtilization, availabilityClass } from "./capacity.js";
import { formatDate } from "./dates.js";
import { t, tx, getLang } from "../i18n/index.js";

const STATUS_WORDS = [
  [/\b(pending|waiting|open|new|submitted)\b/, ["SUBMITTED", "UNDER_REVIEW"]],
  [/\bunder review\b/, ["UNDER_REVIEW"]],
  [/\b(approved|reserved|granted|active)\b/, ["RESERVED", "APPROVED"]],
  [/\b(rejected|declined|refused)\b/, ["REJECTED"]],
  [/\b(expired|lapsed)\b/, ["EXPIRED"]],
  [/\bin[- ]service\b/, ["IN_SERVICE"]],
  [/\b(revision|returned|changes needed)\b/, ["REVISION_REQUIRED"]],
  [/\b(completion|completed)\b/, ["COMPLETION_NOTICE", "COMPLETED"]],
];

// Arabic phrasing of the same questions. Arabic words take prefixes such as
// "ال" and "و", so these match anywhere in the text rather than on word edges.
const STATUS_WORDS_AR = [
  [/قيد المراجعة/, ["UNDER_REVIEW"]],
  [/معلق|قيد الانتظار|جديد|مقدم/, ["SUBMITTED", "UNDER_REVIEW"]],
  [/معتمد|موافق|محجوز|نشط|فعال/, ["RESERVED", "APPROVED"]],
  [/مرفوض|رفض/, ["REJECTED"]],
  [/منته|انتهت/, ["EXPIRED"]],
  [/في الخدمة|قيد الخدمة/, ["IN_SERVICE"]],
  [/تعديل|مراجعة مطلوبة|معاد/, ["REVISION_REQUIRED"]],
  [/إنجاز|اكتمال|مكتمل/, ["COMPLETION_NOTICE", "COMPLETED"]],
];
const AR_OPERATORS = { OOREDOO: /أوريدو|اوريدو/, VODAFONE: /فودافون/, QNBN: /الشبكة القطرية/ };

export function parseQuery(text, prev = null) {
  const t = ` ${text.toLowerCase()} `;
  const q = { intent: null, assetIds: [], requestIds: [], statuses: null, operator: null, zone: null, type: null };

  q.assetIds = [...text.toUpperCase().matchAll(/\b(DS|MH)-?(\d{4})\b/g)].map((m) => `${m[1]}-${m[2]}`);
  q.requestIds = [...text.toUpperCase().matchAll(/\b([OVQ])-(DR|MA)-(\d{4})-(\d{1,5})\b/g)].map((m) => `${m[1]}-${m[2]}-${m[3]}-${m[4].padStart(5, "0")}`);
  for (const [re, st] of [...STATUS_WORDS, ...STATUS_WORDS_AR]) if (re.test(t)) { q.statuses = st; break; }
  for (const op of Object.values(OPERATORS)) if (t.includes(op.code.toLowerCase()) || t.includes(op.name.toLowerCase().split(" ")[0]) || AR_OPERATORS[op.code]?.test(t)) q.operator = op.code;
  const z = t.match(/(?:zone|منطقة|المنطقة)\s*(\d{1,3})/);
  if (z) q.zone = Number(z[1]);
  if (/\b(access|entry|visit)\b|دخول|وصول|زيارة/.test(t)) q.type = "MANHOLE_ACCESS";
  else if (/\b(reservation|reservations|duct space|reserve)\b|حجز|حجوزات/.test(t)) q.type = "DUCT_RESERVATION";

  if (/\bhelp\b|what can you|مساعدة|ماذا يمكنك/.test(t)) q.intent = "help";
  else if (q.requestIds.length) q.intent = "request";
  else if (/work ?orders?|projects?|أوامر العمل|أمر عمل|أوامر عمل|مشاريع|مشروع/.test(t)) q.intent = "workorders";
  else if (/conflict|clash|overlap|block(ed|age)?|locked|تعارض|تداخل|إغلاق|مغلق/.test(t)) q.intent = "conflicts";
  else if (/schedule|calendar|booked|جدول|مواعيد/.test(t)) q.intent = "schedule";
  else if ((/\b(available|free|capacity|space)\b/.test(t) || /متاح|متوفر|سعة|مساحة/.test(t)) && !q.type) q.intent = "capacity";
  else if (q.assetIds.length && !q.type) q.intent = "asset";
  else if (q.type || q.statuses || /request|reservation|طلب|طلبات/.test(t)) q.intent = "requests";
  else if (/summary|overview|stats|count|how many|ملخص|إحصائيات|كم عدد/.test(t)) q.intent = "summary";
  else if (q.zone && /manhole|غرف/.test(t)) q.intent = "manholes";
  else if (q.zone && /duct|span|مسار/.test(t)) q.intent = "capacity";

  // Follow-up refinement: "only approved ones", "and in zone 60", "what about QNBN"
  const isFollowUp = /^\s*(only|just|and|also|now|what about|how about|filter|those|same)\b/.test(text.toLowerCase()) || /^\s*(فقط|و|ماذا عن|كذلك|أيضا|أيضًا)/.test(text);
  if (prev && (isFollowUp || !q.intent)) {
    return {
      ...prev,
      intent: q.intent && q.intent !== "requests" ? q.intent : prev.intent,
      statuses: q.statuses ?? prev.statuses,
      operator: q.operator ?? prev.operator,
      zone: q.zone ?? prev.zone,
      type: q.type ?? prev.type,
      assetIds: q.assetIds.length ? q.assetIds : prev.assetIds,
      requestIds: q.requestIds.length ? q.requestIds : prev.requestIds,
    };
  }
  if (!q.intent) q.intent = "unknown";
  return q;
}

const requestAssets = (r) => (r.type === "DUCT_RESERVATION" ? [...r.ductIds, ...(r.manholeIds || [])] : r.manholeIds);
const zoneOfRequest = (r, idx) => {
  const first = requestAssets(r)[0];
  return idx[first]?.zone;
};

export function answerQuery(q, state, user) {
  const ducts = state?.network?.ducts || [];
  const manholes = state?.network?.manholes || [];
  const allRequests = state?.requests || [];
  const workOrders = state?.workOrders || [];
  const blockages = state?.blockages || [];
  const idx = Object.fromEntries([...ducts, ...manholes].map((a) => [a.assetId, a]));
  const requests = visibleRequests(user, allRequests);
  const byId = Object.fromEntries(allRequests.map((r) => [r.id, r]));
  const out = (text, items = []) => ({ text, items, assetIds: [...new Set(items.flatMap((i) => i.assetIds || []))] });
  const zoneText = (z) => t("zone {zone}", { zone: z });
  const safeQ = q && typeof q === "object" ? q : { intent: "unknown" };
  const qAssets = Array.isArray(safeQ.assetIds) ? safeQ.assetIds : [];
  const qReqs = Array.isArray(safeQ.requestIds) ? safeQ.requestIds : [];
  const qStatuses = Array.isArray(safeQ.statuses) ? safeQ.statuses.filter((s) => STATUS[s]) : null;
  const validStatuses = qStatuses?.length ? qStatuses : null;
  const qOp = safeQ.operator && OPERATORS[safeQ.operator] ? safeQ.operator : null;
  const qZone = Number.isFinite(safeQ.zone) ? safeQ.zone : null;

  switch (safeQ.intent) {
    case "help":
      return out(t('You can ask things like: "show DS-0012", "pending reservations", "approved access requests in zone 61", "access schedule for MH-1011", "active work orders", "conflicts" or "available ducts in zone 60". Follow up with "only rejected" or "what about zone 63".'));
    case "asset": {
      const items = qAssets.map((id) => idx[id]).filter(Boolean).map((a) => ({
        label: a.assetId,
        sub:
          a.assetType === "DUCT"
            ? t("{class} span, {length} m, {street}, zone {zone} - {pct}% used", { class: tx(a.ductClass), length: a.lengthM, street: tx(a.street), zone: a.zone, pct: Math.round(ductUtilization(a, byId)) })
            : `${tx(a.mhType)}${t(", ")}${tx(a.street)}${t(", ")}${zoneText(a.zone)}`,
        assetIds: [a.assetId],
      }));
      return items.length
        ? out(t(items.length > 1 ? "Found {n} assets. Selected and highlighted on the map." : "Found 1 asset. Selected and highlighted on the map.", { n: items.length }), items)
        : out(t("I couldn't find {ids}.", { ids: qAssets.join(", ") }));
    }
    case "request": {
      const items = qReqs.map((id) => requests.find((r) => r.id === id)).filter(Boolean).map((r) => reqItem(r));
      return items.length ? out(t("Here is the request. Its assets are highlighted on the map."), items) : out(t("That request isn't visible to you, or doesn't exist."));
    }
    case "requests":
    case "manholes": {
      let list = requests;
      if (safeQ.type) list = list.filter((r) => r.type === safeQ.type);
      if (validStatuses) list = list.filter((r) => validStatuses.includes(r.status));
      if (qOp) {
        if (!isCra(user) && qOp !== user?.operator) return out(t("You can only see your own organisation's requests."));
        list = list.filter((r) => r.operator === qOp);
      }
      if (qZone !== null) list = list.filter((r) => zoneOfRequest(r, idx) === qZone);
      if (qAssets.length) list = list.filter((r) => requestAssets(r).some((a) => qAssets.includes(a)));
      const items = list.slice(0, 15).map(reqItem);
      const what = t(safeQ.type === "MANHOLE_ACCESS" ? "access requests" : safeQ.type ? "reservations" : "requests");
      // English keeps its word order ("approved reservations for Ooredoo");
      // Arabic puts the noun first and the statuses after it.
      const statuses = validStatuses ? validStatuses.map((s) => (getLang() === "en" ? STATUS[s].label.toLowerCase() : t(STATUS[s].label))).join(" / ") : null;
      const desc = [
        getLang() === "en" ? statuses : null,
        what,
        getLang() !== "en" && statuses ? `(${statuses})` : null,
        qOp ? t("for {operator}", { operator: t(OPERATORS[qOp].name) }) : null,
        qZone !== null ? t("in zone {zone}", { zone: qZone }) : null,
      ].filter(Boolean).join(" ");
      return out(
        list.length ? t(list.length > 15 ? "{n} {what} (showing 15)." : "{n} {what}.", { n: list.length, what: desc }) : t("No {what} found.", { what: desc }),
        items
      );
    }
    case "schedule": {
      const ids = qAssets.filter((a) => a.startsWith("MH"));
      const list = allRequests.filter((r) => r.type === "MANHOLE_ACCESS" && ["SUBMITTED", "UNDER_REVIEW", "APPROVED"].includes(r.status) && (!ids.length || r.manholeIds.some((m) => ids.includes(m))));
      const items = list.flatMap((r) =>
        (r.windows || []).filter((w) => !ids.length || ids.includes(w.manholeId)).map((w) => ({
          label: `${w.manholeId}: ${formatDate(w.start)} - ${formatDate(w.end)}`,
          sub: isCra(user) || r.operator === user?.operator ? `${r.id} (${t(STATUS[r.status]?.label || r.status)})` : t("Booked by another licensee"),
          assetIds: [w.manholeId],
        }))
      );
      return out(items.length ? t("{n} booked access window(s).", { n: items.length }) : t("No access bookings found."), items.slice(0, 20));
    }
    case "workorders": {
      const items = workOrders.filter((w) => w.stage !== "WO_COMPLETE").map((w) => ({
        label: `${w.id} - ${w.name}`,
        sub: t("Stage: {stage}", { stage: getLang() === "en" ? w.stage.replace(/_/g, " ").toLowerCase() : t(WO_STAGE_LABEL[w.stage] ?? w.stage) }),
        assetIds: [...ducts, ...manholes].filter((a) => a.projectId === w.projectId).map((a) => a.assetId),
      }));
      return out(t("{n} active work order(s).", { n: items.length }), items);
    }
    case "conflicts": {
      const items = [];
      for (const b of blockages.filter((x) => x.status !== "RESOLVED")) items.push({ label: t("Blockage {id}", { id: b.id }), sub: b.description, assetIds: b.assetIds });
      for (const a of [...ducts, ...manholes].filter((x) => x.locked)) items.push({ label: t("{id} locked", { id: a.assetId }), sub: t("Locked by CRA"), assetIds: [a.assetId] });
      for (const d of ducts.filter((x) => x.blocked)) items.push({ label: t("{id} blocked", { id: d.assetId }), sub: tx(d.street), assetIds: [d.assetId] });
      return out(items.length ? t("{n} conflict location(s) (blockages and locks).", { n: items.length }) : t("No conflicts found."), items);
    }
    case "capacity": {
      let avail = ducts.filter((d) => d.lifecycle === "IPL" && !d.blocked && !d.locked);
      if (qZone !== null) avail = avail.filter((d) => d.zone === qZone);
      const ranked = avail
        .map((d) => ({ d, pct: ductUtilization(d, byId) }))
        .filter((x) => availabilityClass(x.pct, state?.rules?.allowedUtilizationPct ?? 75) === "available")
        .sort((a, b) => a.pct - b.pct)
        .slice(0, 12);
      return out(
        ranked.length
          ? t(qZone !== null ? "{n} spans with good free capacity in zone {zone} (least used first)." : "{n} spans with good free capacity (least used first).", { n: ranked.length, zone: qZone })
          : t("No spans with good free capacity found."),
        ranked.map(({ d, pct }) => ({ label: d.assetId, sub: t("{pct}% used, {class}, {street}", { pct: Math.round(pct), class: tx(d.ductClass), street: tx(d.street) }), assetIds: [d.assetId] }))
      );
    }
    case "summary": {
      const byStatus = {};
      for (const r of requests) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      const activeWo = workOrders.filter((w) => w.stage !== "WO_COMPLETE").length;
      const conflicts = blockages.filter((x) => x.status !== "RESOLVED").length;
      const statusSummary = Object.entries(byStatus)
        .map(([s, n]) => `${n} ${t(STATUS[s]?.label || s).toLowerCase()}`)
        .join(", ");
      return out(
        t("Network has {ducts} ducts and {manholes} manholes. You can see {reqs} request(s){statuses}, {wo} active work order(s), and {conf} open blockage(s).", {
          ducts: ducts.length,
          manholes: manholes.length,
          reqs: requests.length,
          statuses: statusSummary ? ` (${statusSummary})` : "",
          wo: activeWo,
          conf: conflicts,
        })
      );
    }
    case "answer": {
      const validAssets = qAssets.filter((id) => idx[id]);
      const items = validAssets.map((id) => ({
        label: id,
        sub: idx[id].assetType === "DUCT"
          ? t("{class} span, {length} m, {street}, zone {zone}", { class: tx(idx[id].ductClass), length: idx[id].lengthM, street: tx(idx[id].street), zone: idx[id].zone })
          : `${tx(idx[id].mhType)}${t(", ")}${tx(idx[id].street)}${t(", ")}${zoneText(idx[id].zone)}`,
        assetIds: [id],
      }));
      return out(safeQ.reply || t("Here is what I found."), items);
    }
    default:
      return out(t('Sorry, I didn\'t understand that. Try "pending reservations", "show MH-1011" or type "help".'));
  }
}

/**
 * Builds a role-filtered summary of visible DMS state for an external LLM,
 * ensuring operators never see another operator's private requests.
 */
export function buildChatContext(state, user) {
  const requests = visibleRequests(user, state.requests);
  const byStatus = {};
  for (const r of requests) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  const zones = [...new Set([...state.network.ducts, ...state.network.manholes].map((a) => a.zone))].sort((a, b) => a - b);
  return {
    role: user?.role || "GUEST",
    operator: user?.operator || null,
    lang: getLang(),
    network: {
      ductCount: state.network.ducts.length,
      manholeCount: state.network.manholes.length,
      zones,
      sampleDucts: state.network.ducts.slice(0, 8).map((d) => d.assetId),
      sampleManholes: state.network.manholes.slice(0, 8).map((m) => m.assetId),
    },
    visibleRequests: {
      total: requests.length,
      byStatus,
      recent: requests.slice(0, 12).map((r) => ({ id: r.id, type: r.type, status: r.status, operator: r.operator })),
    },
    activeWorkOrders: state.workOrders.filter((w) => w.stage !== "WO_COMPLETE").map((w) => ({ id: w.id, name: w.name, stage: w.stage })),
    openBlockages: state.blockages.filter((b) => b.status !== "RESOLVED").map((b) => ({ id: b.id, assetIds: b.assetIds, description: b.description })),
  };
}

const WO_STAGE_LABEL = { DD: "Detailed design", UNDER_CONSTRUCTION: "Under construction", CONSTRUCTION_COMPLETE: "Construction complete", WO_COMPLETE: "Work order complete" };

function reqItem(r) {
  return {
    label: `${r.id} - ${t(STATUS[r.status].label)}`,
    sub:
      r.type === "DUCT_RESERVATION"
        ? t("{n} span(s), {count} x {cable}", { n: r.ductIds.length, count: r.cableCount, cable: r.cableType })
        : t("{n} manhole(s), {purpose}", { n: r.manholeIds.length, purpose: tx(r.purposeLabel) }),
    requestId: r.id,
    assetIds: requestAssets(r),
  };
}
