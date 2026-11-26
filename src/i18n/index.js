// Bilingual (English / Arabic) interface support.
//
// - English text in the code is the translation key: t("Review queue").
// - Parameters use {name} placeholders: t("{n} selected", { n: 3 }).
// - tx(text) translates text produced earlier by the business rules or stored
//   in the data (notifications, validation errors, audit details). It tries an
//   exact match first, then the parameterised patterns in the dictionary, so
//   "Request O-DR-2026-00004 was not found." matches "Request {id} was not found.".
// - The chosen language is remembered in the browser and applied to <html>
//   (lang + dir) so the whole layout mirrors for Arabic.

// Plain JavaScript (no React) so the business rules and their tests can use
// it; the React hook lives in ./useLang.js.
import { AR, AR_PATTERNS } from "./ar.js";

export const LANGS = {
  en: { code: "en", label: "English", short: "EN", dir: "ltr", locale: "en-GB" },
  // Arabic text with Latin digits, matching request IDs, coordinates and asset codes.
  ar: { code: "ar", label: "العربية", short: "ع", dir: "rtl", locale: "ar-QA-u-nu-latn" },
};

const STORAGE_KEY = "cra-dms-lang";
const hasWindow = typeof window !== "undefined";

function readStored() {
  try {
    const v = hasWindow ? window.localStorage.getItem(STORAGE_KEY) : null;
    return LANGS[v] ? v : "en";
  } catch {
    return "en";
  }
}

let lang = readStored();
const listeners = new Set();

function applyToDocument() {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.lang = lang;
  el.dir = LANGS[lang].dir;
  document.title = t("CRA Duct Management System");
}

export const getLang = () => lang;
export const isRtl = () => LANGS[lang].dir === "rtl";
export const locale = () => LANGS[lang].locale;

export function setLang(next) {
  if (!LANGS[next] || next === lang) return;
  lang = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
  applyToDocument();
  listeners.forEach((l) => l());
}

export function subscribeLang(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}



// Keys used in Arabic mode that have no translation yet (development aid).
const missing = new Set();
if (hasWindow) window.__i18nMissing = missing;

function fill(template, params) {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, k) => (params[k] === undefined || params[k] === null ? m : String(params[k])));
}

// Arabic counts use six plural forms (zero, one, two, few, many, other). A
// dictionary entry may give them as an object; {n} selects the form.
let pluralRules = null;
function pick(entry, params) {
  if (typeof entry !== "object" || entry === null) return entry;
  const n = Number(params?.n);
  if (!Number.isFinite(n)) return entry.other;
  if (!pluralRules) pluralRules = new Intl.PluralRules("ar");
  return entry[pluralRules.select(n)] ?? entry.other;
}

// English singular/plural for keys written with "(s)" in the code.
const EN_PLURALS = {
  "{n} feature(s) matched ({where}).": { one: "{n} feature matched ({where}).", other: "{n} features matched ({where})." },
  "{n} update(s) to review": { one: "{n} update to review", other: "{n} updates to review" },
  "{n} access booking(s):": { one: "{n} access booking:", other: "{n} access bookings:" },
  "Space is available on all {n} span(s) within the {pct}% limit. You can submit the request.": {
    one: "Space is available on all {n} span within the {pct}% limit. You can submit the request.",
    other: "Space is available on all {n} spans within the {pct}% limit. You can submit the request.",
  },
  "{n} span(s), {count} x {cable}": { one: "{n} span, {count} x {cable}", other: "{n} spans, {count} x {cable}" },
  "{n} manhole(s), {purpose}": { one: "{n} manhole, {purpose}", other: "{n} manholes, {purpose}" },
  "{n} booked access window(s).": { one: "{n} booked access window.", other: "{n} booked access windows." },
  "{n} active work order(s).": { one: "{n} active work order.", other: "{n} active work orders." },
  "{n} conflict location(s) (blockages and locks).": { one: "{n} conflict location (blockages and locks).", other: "{n} conflict locations (blockages and locks)." },
  "You were signed out because the portal was idle for {n} minute(s).": {
    one: "You were signed out because the portal was idle for {n} minute.",
    other: "You were signed out because the portal was idle for {n} minutes.",
  },
};
let enRules = null;

/** Translate a UI string written in the code. */
export function t(text, params) {
  if (text === undefined || text === null || text === "") return text;
  if (lang === "en") {
    const forms = EN_PLURALS[text];
    if (forms && params && Number.isFinite(Number(params.n))) {
      if (!enRules) enRules = new Intl.PluralRules("en");
      return fill(forms[enRules.select(Number(params.n))] ?? forms.other, params);
    }
    return fill(text, params);
  }
  const hit = AR[text];
  if (hit === undefined) missing.add(text);
  return fill(pick(hit, params) ?? text, params);
}

// ---- runtime / stored text ----

let patterns = null;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Only the system-message part of the dictionary is used for patterns. In
// short patterns the placeholders at the edges are "strict": the captured
// text must be an ID/number or itself a known phrase. Free text that users
// type (remarks, descriptions) is therefore never half-translated.
const ANY = "([\\s\\S]+?)";
const isIdLike = (v) => /\d/.test(v) && !/\s/.test(v);

function compilePatterns() {
  patterns = [];
  for (const [en, ar] of Object.entries(AR_PATTERNS)) {
    if (!/\{\w+\}/.test(en)) continue;
    const parts = en.split(/(\{\w+\})/).filter((p) => p !== "");
    const literal = parts.filter((p) => !/^\{\w+\}$/.test(p)).join("").length;
    if (literal < 4) continue;
    const names = [];
    const strict = [];
    const startsLiteral = !/^\{\w+\}$/.test(parts[0]);
    const source = parts
      .map((part, i) => {
        const m = part.match(/^\{(\w+)\}$/);
        if (!m) return escapeRe(part);
        names.push(m[1]);
        const atEdge = i === 0 || i === parts.length - 1;
        // "Assigned to {a}": a fixed opening phrase is specific enough
        const trailingAfterPhrase = i === parts.length - 1 && startsLiteral && literal >= 10;
        strict.push(atEdge && literal < 15 && !trailingAfterPhrase);
        return ANY;
      })
      .join("");
    patterns.push({ re: new RegExp(`^${source}$`), names, strict, ar, literal });
  }
  // most specific (longest fixed text) first
  patterns.sort((a, b) => b.literal - a.literal);
}

/**
 * Translate text that was produced at runtime in English (by the business
 * rules) or stored in the data. Unknown text (names, free-text remarks typed
 * by users) is returned unchanged.
 */
export function tx(text, depth = 0) {
  if (lang === "en" || typeof text !== "string" || !text) return text;
  const exact = AR[text];
  if (exact !== undefined) return pick(exact);
  const trimmed = text.trim();
  if (trimmed !== text && AR[trimmed] !== undefined) return pick(AR[trimmed]);
  if (depth > 2) return text;
  if (!patterns) compilePatterns();
  for (const p of patterns) {
    const m = text.match(p.re);
    if (!m) continue;
    const values = m.slice(1);
    if (p.strict.some((s, i) => s && !isIdLike(values[i]) && AR[values[i]] === undefined)) continue;
    const params = {};
    p.names.forEach((n, i) => (params[n] = tx(values[i], depth + 1)));
    return fill(p.ar, params);
  }
  // "Label: value" where both halves are known ("QNBN: Maintenance")
  const colon = text.indexOf(": ");
  if (colon > 0) {
    const left = AR[text.slice(0, colon)];
    const right = text.slice(colon + 2);
    const rightAr = tx(right, depth + 1);
    if (left !== undefined && rightAr !== right) return `${left}: ${rightAr}`;
  }
  return text;
}

// ---- formatting ----

export function formatNumber(n, opts) {
  if (n === null || n === undefined || Number.isNaN(n)) return "-";
  return Number(n).toLocaleString(locale(), opts);
}

// Apply the saved language once everything above is defined.
applyToDocument();
