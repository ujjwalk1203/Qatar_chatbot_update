// Minimal hash router (no extra dependency): #/path?query
import { useSyncExternalStore } from "react";

function current() {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = raw.split("?");
  return { path, query: Object.fromEntries(new URLSearchParams(qs)), raw };
}

let snapshot = current();
const listeners = new Set();
window.addEventListener("hashchange", () => {
  snapshot = current();
  listeners.forEach((l) => l());
});

export function useRoute() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot
  );
}

/**
 * Remove the #/page part of the address (used when signing out), so the
 * address bar goes back to the plain site address. Replaces the current
 * history entry instead of adding one.
 */
export function clearRoute() {
  if (!window.location.hash) return;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  snapshot = current();
  listeners.forEach((l) => l());
}

export function navigate(to, { replace = false } = {}) {
  const target = to.startsWith("#") ? to : `#${to}`;
  if (replace) window.location.replace(target);
  else window.location.hash = target;
}

// "/cra/review/:id" against "/cra/review/O-DR-2026-00001" -> { id }
export function matchPath(pattern, path) {
  const p = pattern.split("/");
  const a = path.split("/");
  if (p.length !== a.length) return null;
  const params = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) params[p[i].slice(1)] = decodeURIComponent(a[i]);
    else if (p[i] !== a[i]) return null;
  }
  return params;
}

export function Link({ to, children, className, ...rest }) {
  return (
    <a href={`#${to}`} className={className} {...rest}>
      {children}
    </a>
  );
}
