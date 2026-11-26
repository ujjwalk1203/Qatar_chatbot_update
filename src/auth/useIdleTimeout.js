import { useCallback, useEffect, useRef, useState } from "react";

// Idle (inactivity) timeout for a signed-in session - tender 3.4.1 session control.
//
// - Any mouse, touch, keyboard, wheel or scroll activity counts, also on the map.
// - The time of the last activity is shared through localStorage, so working in
//   one tab keeps the other open DMS tabs signed in, and all tabs sign out
//   together when the user has been idle everywhere.
// - Time is measured with timestamps, not one long timer: after the computer
//   sleeps or a background tab wakes up, the check runs again at once.

const KEY = "cra-dms-last-activity";
const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"];
const SHARE_EVERY_MS = 1_000;

const shared = {
  get() {
    try {
      const v = Number(window.localStorage.getItem(KEY));
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch {
      return 0;
    }
  },
  set(v) {
    try {
      window.localStorage.setItem(KEY, String(v));
    } catch {
      /* storage blocked: this tab still times out on its own */
    }
  },
  clear() {
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};

/** Record activity now (call after a successful sign-in). */
export const markActive = () => shared.set(Date.now());

/** Forget the last activity (call on sign-out). */
export const clearActivity = () => shared.clear();

/** True when a previous session in this browser has been idle for longer than the timeout. */
export function idleExpired(timeoutMs) {
  const last = shared.get();
  return last > 0 && Date.now() - last >= timeoutMs;
}

/**
 * Signs the user out after `timeoutMs` without activity.
 * Returns `secondsLeft` (a number during the last `warningMs`, otherwise null)
 * and `stayActive()` to keep the session from the warning dialog.
 */
export function useIdleTimeout({ enabled, timeoutMs, warningMs, onTimeout }) {
  const [secondsLeft, setSecondsLeft] = useState(null);
  const last = useRef(0);
  const lastShared = useRef(0);
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  const touch = useCallback(() => {
    const now = Date.now();
    last.current = now;
    if (now - lastShared.current >= SHARE_EVERY_MS) {
      lastShared.current = now;
      shared.set(now);
    }
  }, []);

  const stayActive = useCallback(() => {
    lastShared.current = 0;
    touch();
    setSecondsLeft(null);
  }, [touch]);

  useEffect(() => {
    if (!enabled) {
      setSecondsLeft(null);
      return;
    }
    let done = false;
    lastShared.current = 0;
    touch();

    const check = () => {
      if (done) return;
      const idle = Date.now() - Math.max(last.current, shared.get());
      if (idle >= timeoutMs) {
        done = true;
        setSecondsLeft(null);
        onTimeoutRef.current?.();
        return;
      }
      const left = timeoutMs - idle;
      setSecondsLeft(left <= warningMs ? Math.ceil(left / 1000) : null);
    };
    const onVisible = () => document.visibilityState === "visible" && check();

    EVENTS.forEach((e) => window.addEventListener(e, touch, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    const timer = window.setInterval(check, 1_000);
    return () => {
      done = true;
      window.clearInterval(timer);
      EVENTS.forEach((e) => window.removeEventListener(e, touch, { capture: true }));
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
    };
  }, [enabled, timeoutMs, warningMs, touch]);

  return { secondsLeft, stayActive };
}
