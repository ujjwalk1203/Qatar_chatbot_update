// Business-rule tests. Run with `npm test` (Node's built-in test runner).
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { allocateCables, expandCables, boreUtilization, circleArea } from "../capacity.js";
import { checkContiguity, orderRoute } from "../network.js";
import { makeRequestId, validateAccessRequest, validateReservation, slaState, reservationExpiry, suggestFreeWindow } from "../requests.js";
import { addWorkingDays, rangesOverlap, toISODate, addDays } from "../dates.js";
import { DEFAULT_RULES } from "../constants.js";
import { visibleRequests, can } from "../permissions.js";
import { parseQuery, answerQuery, buildChatContext } from "../chat.js";
import { detectProvider, extractJson, normalizeIntent } from "../../services/chatbot.js";

const rules = DEFAULT_RULES;
const bore = (id, cables = [], subducts = []) => ({ id, diameterMm: 100, cables, subducts });
const cable = (d, status = "in-service") => ({ diameterMm: d, status, operator: "OOREDOO" });

describe("capacity", () => {
  test("open bore utilisation is cable area over bore area", () => {
    const b = bore("Bore-01", [cable(50)]);
    assert.equal(Math.round(boreUtilization(b, {}).pct), 25);
  });

  test("allocation refuses cables beyond the allowed %", () => {
    // 70% already used: one more 20 mm cable (4%) fits, a 40 mm (16%) does not
    const used = Math.sqrt(0.7) * 100;
    const duct = { bores: [bore("Bore-01", [cable(used)])] };
    assert.equal(allocateCables(duct, [{ cableType: "X", diameterMm: 20 }], 75, {}).ok, true);
    assert.equal(allocateCables(duct, [{ cableType: "X", diameterMm: 40 }], 75, {}).ok, false);
  });

  test("sub-ducts take one cable each and respect the % at bore level", () => {
    const sds = [1, 2, 3, 4].map((i) => ({ id: `SD-${i}`, diameterMm: 32, cables: [] }));
    const duct = { bores: [bore("Bore-01", [], sds)] };
    const res = allocateCables(duct, expandCables(rules.cableTypes, "SMF-24", 4), 75, {});
    // 4 sub-ducts at 75% -> at most 3 can be filled
    assert.equal(res.placements.length, 3);
    assert.equal(res.ok, false);
  });

  test("cables of rejected requests no longer occupy space", () => {
    const b = bore("Bore-01", [{ diameterMm: 80, status: "requested", reservationId: "R1" }]);
    assert.ok(boreUtilization(b, { R1: { status: "UNDER_REVIEW" } }).pct > 60);
    assert.equal(boreUtilization(b, { R1: { status: "REJECTED" } }).pct, 0);
  });

  test("circle area", () => assert.equal(Math.round(circleArea(100)), 7854));
});

describe("route contiguity", () => {
  const d = (id, a, b) => ({ assetId: id, fromMh: a, toMh: b });
  test("a chain of spans is contiguous", () => {
    const res = checkContiguity([d("S1", "A", "B"), d("S2", "B", "C"), d("S3", "C", "D")]);
    assert.equal(res.ok, true);
    assert.deepEqual(res.ends.sort(), ["A", "D"]);
  });
  test("separate groups are rejected", () => {
    assert.equal(checkContiguity([d("S1", "A", "B"), d("S2", "C", "D")]).ok, false);
  });
  test("branches are rejected", () => {
    assert.equal(checkContiguity([d("S1", "A", "B"), d("S2", "B", "C"), d("S3", "B", "D")]).ok, false);
  });
  test("route is ordered end to end", () => {
    const ordered = orderRoute([d("S2", "B", "C"), d("S1", "A", "B"), d("S3", "C", "D")]);
    assert.deepEqual(ordered.map((x) => x.assetId).join(), ordered[0].assetId === "S1" ? "S1,S2,S3" : "S3,S2,S1");
  });
});

describe("request IDs", () => {
  test("operator prefix O / V / Q", () => {
    assert.equal(makeRequestId("DUCT_RESERVATION", "OOREDOO", 2026, 42), "O-DR-2026-00042");
    assert.equal(makeRequestId("MANHOLE_ACCESS", "VODAFONE", 2026, 7), "V-MA-2026-00007");
    assert.equal(makeRequestId("DUCT_RESERVATION", "QNBN", 2027, 1), "Q-DR-2027-00001");
  });
});

describe("reservation validation", () => {
  const mh = (id, extra = {}) => ({ assetId: id, coords: [51.5, 25.3], lifecycle: "IPL", ...extra });
  const duct = (id, a, b, extra = {}) => ({ assetId: id, fromMh: a, toMh: b, lifecycle: "IPL", lengthM: 100, bores: [bore("Bore-01")], ...extra });
  const network = { manholes: [mh("M1"), mh("M2"), mh("M3"), mh("M4", { lifecycle: "PDA" })], ducts: [duct("D1", "M1", "M2"), duct("D2", "M2", "M3"), duct("D3", "M3", "M4", { lifecycle: "PDA" })] };
  const ctx = { network, rules, requestsById: {} };

  test("valid contiguous route passes", () => {
    const v = validateReservation({ ductIds: ["D1", "D2"], cableType: "SMF-48", cableCount: 2 }, ctx);
    assert.equal(v.ok, true, v.errors.join("; "));
  });
  test("spans under construction cannot be reserved", () => {
    const v = validateReservation({ ductIds: ["D2", "D3"], cableType: "SMF-48", cableCount: 1 }, ctx);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.includes("construction")));
  });
  test("manhole limit is enforced", () => {
    const v = validateReservation({ ductIds: ["D1", "D2"], cableType: "SMF-48", cableCount: 1 }, { ...ctx, rules: { ...rules, maxManholesPerRequest: 2 } });
    assert.ok(v.errors.some((e) => e.includes("at most 2 manholes")));
  });
});

describe("manhole access", () => {
  const now = new Date("2026-10-15T08:00:00Z");
  const network = { manholes: [{ assetId: "M1", lifecycle: "IPL" }, { assetId: "M2", lifecycle: "IPL", locked: true }], ducts: [] };
  const existing = [{ id: "V-MA-2026-00001", type: "MANHOLE_ACCESS", operator: "VODAFONE", status: "APPROVED", windows: [{ manholeId: "M1", start: "2026-10-20", end: "2026-10-22" }] }];
  const base = { manholeIds: ["M1"], purpose: "MAINTENANCE", contractor: "ACME" };
  const ctx = { network, rules, requests: existing, operator: "OOREDOO", now };

  test("overlapping dates with another operator are rejected", () => {
    const v = validateAccessRequest({ ...base, start: "2026-10-21", end: "2026-10-23" }, ctx);
    assert.equal(v.ok, false);
    assert.equal(v.conflicts.length, 1);
  });
  test("free dates pass", () => {
    const v = validateAccessRequest({ ...base, start: "2026-10-25", end: "2026-10-26" }, ctx);
    assert.equal(v.ok, true, v.errors.join("; "));
  });
  test("installation needs an approved reservation", () => {
    const v = validateAccessRequest({ ...base, purpose: "CABLE_INSTALL", start: "2026-10-25", end: "2026-10-26" }, ctx);
    assert.ok(v.errors.some((e) => e.includes("reservation")));
  });
  test("start date respects notice period", () => {
    const v = validateAccessRequest({ ...base, start: "2026-10-15", end: "2026-10-16" }, ctx);
    assert.ok(v.errors.some((e) => e.includes("notice")));
  });
  test("next free window skips the whole booked range (any time zone)", () => {
    const s = suggestFreeWindow("M1", 2, "2026-10-21", existing.map((r) => ({ ...r, windows: [{ manholeId: "M1", start: "2026-10-20", end: "2026-10-23" }] })));
    assert.deepEqual(s, { start: "2026-10-24", end: "2026-10-25" });
  });
  test("locked manholes are refused", () => {
    const v = validateAccessRequest({ ...base, manholeIds: ["M2"], start: "2026-10-25", end: "2026-10-26" }, ctx);
    assert.ok(v.errors.some((e) => e.includes("locked")));
  });
});

describe("dates, SLA and expiry", () => {
  test("working days skip Friday and Saturday", () => {
    // Thu 15 Oct 2026 + 1 working day = Sun 18 Oct
    assert.equal(toISODate(addWorkingDays(new Date("2026-10-15T09:00:00Z"), 1)), "2026-10-18");
  });
  test("ranges overlap inclusively", () => {
    assert.equal(rangesOverlap("2026-10-01", "2026-10-05", "2026-10-05", "2026-10-07"), true);
    assert.equal(rangesOverlap("2026-10-01", "2026-10-04", "2026-10-05", "2026-10-07"), false);
  });
  test("SLA breached after due date", () => {
    const req = { status: "UNDER_REVIEW", submittedAt: "2026-10-01T08:00:00Z", reviewDueAt: "2026-10-08T08:00:00Z" };
    assert.equal(slaState(req, rules, new Date("2026-10-09T08:00:00Z")).state, "breached");
    assert.equal(slaState(req, rules, new Date("2026-10-07T20:00:00Z")).state, "due-soon");
  });
  test("reservation valid 6 months, +3 per extension", () => {
    assert.equal(toISODate(reservationExpiry("2026-01-31T00:00:00Z", rules)).slice(0, 7), "2026-07");
    assert.equal(toISODate(reservationExpiry("2026-01-15T00:00:00Z", rules, 1)), toISODate(addDays(new Date("2026-10-15T00:00:00Z"), 0)));
  });
});

describe("permissions", () => {
  const reqs = [{ id: "a", operator: "OOREDOO" }, { id: "b", operator: "VODAFONE" }];
  test("operators only see their own requests", () => {
    assert.deepEqual(visibleRequests({ role: "OPERATOR_USER", operator: "OOREDOO" }, reqs).map((r) => r.id), ["a"]);
    assert.equal(visibleRequests({ role: "CRA_REVIEWER" }, reqs).length, 2);
  });
  test("only supervisors override", () => {
    assert.equal(can({ role: "CRA_REVIEWER" }, "request:override"), false);
    assert.equal(can({ role: "CRA_SUPERVISOR" }, "request:override"), true);
  });
});

describe("chatbot intent parser", () => {
  test("finds asset IDs", () => {
    assert.deepEqual(parseQuery("show duct ds-0012").assetIds, ["DS-0012"]);
    assert.deepEqual(parseQuery("where is MH-1004?").assetIds, ["MH-1004"]);
  });
  test("understands status, operator and zone", () => {
    const q = parseQuery("pending reservations for vodafone in zone 61");
    assert.equal(q.intent, "requests");
    assert.deepEqual(q.statuses, ["SUBMITTED", "UNDER_REVIEW"]);
    assert.equal(q.operator, "VODAFONE");
    assert.equal(q.zone, 61);
    assert.equal(q.type, "DUCT_RESERVATION");
  });
  test("follow-up refinements keep context", () => {
    const first = parseQuery("show reservations for ooredoo");
    const follow = parseQuery("only approved ones", first);
    assert.equal(follow.operator, "OOREDOO");
    assert.deepEqual(follow.statuses, ["RESERVED", "APPROVED"]);
  });
  test("parses summary and blockage intents", () => {
    assert.equal(parseQuery("give me a summary").intent, "summary");
    assert.equal(parseQuery("which ducts are locked?").intent, "conflicts");
  });
  test("buildChatContext isolates operator requests and answerQuery handles answer intent", () => {
    const state = {
      network: {
        ducts: [{ assetId: "DS-0001", assetType: "DUCT", ductClass: "TRUNK", lengthM: 120, street: "Corniche", zone: 60 }],
        manholes: [{ assetId: "MH-1001", assetType: "MANHOLE", mhType: "MAIN", street: "Corniche", zone: 60 }],
      },
      requests: [
        { id: "O-DR-2026-00001", type: "DUCT_RESERVATION", status: "SUBMITTED", operator: "OOREDOO", ductIds: ["DS-0001"], manholeIds: ["MH-1001"] },
        { id: "V-DR-2026-00001", type: "DUCT_RESERVATION", status: "APPROVED", operator: "VODAFONE", ductIds: ["DS-0001"], manholeIds: ["MH-1001"] },
      ],
      workOrders: [],
      blockages: [],
      rules: DEFAULT_RULES,
    };
    const ctx = buildChatContext(state, { role: "OPERATOR_USER", operator: "OOREDOO" });
    assert.equal(ctx.visibleRequests.total, 1);
    assert.equal(ctx.visibleRequests.recent[0].operator, "OOREDOO");

    const ans = answerQuery({ intent: "answer", reply: "1 pending request found.", assetIds: ["DS-0001", "INVALID-99"] }, state, { role: "OPERATOR_USER", operator: "OOREDOO" });
    assert.equal(ans.text, "1 pending request found.");
    assert.deepEqual(ans.assetIds, ["DS-0001"]);
  });
  test("detectProvider infers Gemini, OpenAI, or endpoint", () => {
    assert.equal(detectProvider({}), null);
    assert.equal(detectProvider({ chatbotEndpoint: "https://example.com/chat" }), "endpoint");
    assert.equal(detectProvider({ chatbotApiKey: "AIzaSyExampleKey" }), "gemini");
    assert.equal(detectProvider({ chatbotApiKey: "sk-proj-example" }), "openai");
    assert.equal(detectProvider({ chatbotApiKey: "custom-key", chatbotProvider: "openai" }), "openai");
  });
  test("handles malformed LLM intents, unknown statuses/operators, and fenced JSON safely", () => {
    const emptyAns = answerQuery({ intent: "requests", statuses: ["BOGUS_STATUS"], operator: "UNKNOWN_OP" }, {}, { role: "CRA_REVIEWER" });
    assert.equal(typeof emptyAns.text, "string");
    assert.deepEqual(emptyAns.assetIds, []);

    const extracted = extractJson("Here is the JSON:\n```json\n{\"intent\":\"asset\",\"assetIds\":[\"ds-0001\"]}\n```");
    const norm = normalizeIntent(extracted);
    assert.equal(norm.intent, "asset");
    assert.deepEqual(norm.assetIds, ["DS-0001"]);
  });
});
