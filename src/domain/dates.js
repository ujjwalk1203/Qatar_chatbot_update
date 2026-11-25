// Date helpers. Qatar's working week is Sunday to Thursday, so SLA timers in
// working days skip Fridays and Saturdays.
//
// Calendar dates entered by users ("2026-10-21") are treated as local
// calendar days, never as UTC instants, so access windows do not shift by a
// day in time zones east or west of UTC.

import { locale, t } from "../i18n/index.js";

const DAY = 86400000;
export const QATAR_WEEKEND = [5, 6]; // Friday, Saturday (Date.getDay())
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDate(d) {
  if (typeof d === "string") {
    const m = d.match(DATE_ONLY);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return new Date(d);
}

// YYYY-MM-DD of the local calendar day
export function toISODate(d) {
  if (typeof d === "string" && DATE_ONLY.test(d)) return d;
  const x = parseDate(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

export const startOfDay = (d) => {
  const x = parseDate(d);
  x.setHours(0, 0, 0, 0);
  return x;
};

export function addDays(date, n) {
  const x = parseDate(date);
  x.setDate(x.getDate() + n);
  return x;
}

export function addMonths(date, n) {
  const d = parseDate(date);
  const day = d.getDate();
  d.setMonth(d.getMonth() + n);
  if (d.getDate() < day) d.setDate(0); // clamp to month end
  return d;
}

export function addWorkingDays(date, n, weekend = QATAR_WEEKEND) {
  let d = parseDate(date);
  let added = 0;
  while (added < n) {
    d = addDays(d, 1);
    if (!weekend.includes(d.getDay())) added++;
  }
  return d;
}

export function daysBetween(a, b) {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY);
}

// Inclusive calendar ranges [aStart, aEnd] and [bStart, bEnd] overlap?
export function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return startOfDay(aStart) <= startOfDay(bEnd) && startOfDay(bStart) <= startOfDay(aEnd);
}

export function formatDate(d) {
  if (!d) return "-";
  return parseDate(d).toLocaleDateString(locale(), { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateTime(d) {
  if (!d) return "-";
  return new Date(d).toLocaleString(locale(), { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function relativeHours(from, to = new Date()) {
  return (parseDate(from) - new Date(to)) / 3600000;
}

export function formatDuration(hours) {
  const abs = Math.abs(hours);
  if (abs < 1) return t("{n} min", { n: Math.round(abs * 60) });
  if (abs < 48) return t("{n} h", { n: Math.round(abs) });
  return t("{n} days", { n: Math.round(abs / 24) });
}
