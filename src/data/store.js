// Client-side state container for the prototype.
//
// The whole demo database lives in one immutable object. Every write goes
// through transact(): the change is applied to a copy, and only if it
// succeeds does the copy replace the state (so a failed validation never
// leaves half-written data). The state is saved to localStorage so the demo
// survives a page reload, and other open tabs pick up changes - open the
// operator portal in one tab and the CRA portal in another to watch a request
// travel through the workflow.

import { appConfig } from "../config/appConfig.js";
import { createInitialState, SCHEMA_VERSION } from "./initialState.js";
import { runScheduledJobs } from "../services/workflow.js";

const KEY = appConfig.storageKey;
const listeners = new Set();

function load() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.schema === SCHEMA_VERSION ? parsed : null;
  } catch {
    return null;
  }
}

function persist() {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    console.warn("[store] Could not save demo data:", e.message);
  }
}

let state = load() ?? createInitialState();
persist();

const emit = () => listeners.forEach((l) => l());

export const getState = () => state;

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function transact(mutator) {
  const draft = structuredClone(state);
  const result = mutator(draft);
  state = draft;
  persist();
  emit();
  return result;
}

export function resetDemoData() {
  state = createInitialState();
  persist();
  emit();
}

// Keep tabs in sync
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      const next = JSON.parse(e.newValue);
      if (next?.schema === SCHEMA_VERSION) {
        state = next;
        emit();
      }
    } catch {
      /* ignore */
    }
  });
  // Scheduled jobs: reservation expiry, SLA reminders and escalations
  setInterval(() => transact((d) => runScheduledJobs(d, new Date())), 60_000);
}
