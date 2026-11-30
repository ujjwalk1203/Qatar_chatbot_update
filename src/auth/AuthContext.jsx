import { createContext, useContext, useEffect, useMemo, useState, useCallback } from "react";
import { appConfig } from "../config/appConfig.js";
import { useAppState } from "../hooks/useAppState.js";
import { api } from "../services/api.js";
import { portalSignIn, portalSignOut } from "./portalAuth.js";
import * as authApi from "./authApi.js";
import { useIdleTimeout, markActive, clearActivity, idleExpired } from "./useIdleTimeout.js";
import { SessionTimeoutDialog } from "../components/SessionTimeoutDialog.jsx";
import { clearRoute } from "../router.jsx";

// Authentication state for the app.
//
// Password sign-in (VITE_AUTH_MODE=demo or api): the session is a short-lived
// JWT access token held in memory plus a refresh token in an httpOnly cookie.
// On page load (and after a language switch, which re-mounts the app) the
// session is restored silently with the refresh cookie, and the access token
// is renewed a minute before it expires.
//
// Single sign-on (VITE_AUTH_MODE=portal): Portal for ArcGIS / Azure AD.
//
// Idle timeout: after appConfig.auth.sessionTimeoutMinutes without activity
// (default 3) the user is signed out; a warning with a countdown is shown
// during the last sessionWarningSeconds. A session left idle in a closed tab
// is not restored either.

const AuthContext = createContext(null);
const SSO_KEY = "cra-dms-session";
const NOTICE_KEY = "cra-dms-auth-notice";
const mode = appConfig.auth.mode;
const TIMEOUT_MIN = appConfig.auth.sessionTimeoutMinutes;
const TIMEOUT_MS = TIMEOUT_MIN * 60_000;
const WARNING_MS = Math.min(appConfig.auth.sessionWarningSeconds * 1000, TIMEOUT_MS / 2);
const TIMEOUT_NOTICE = { text: "You were signed out because the portal was idle for {n} minute(s).", params: { n: TIMEOUT_MIN } };

const store = {
  read: (k) => {
    try {
      return JSON.parse(window.sessionStorage.getItem(k) || "null");
    } catch {
      return null;
    }
  },
  write: (k, v) => {
    try {
      if (v) window.sessionStorage.setItem(k, JSON.stringify(v));
      else window.sessionStorage.removeItem(k);
    } catch {
      /* private mode */
    }
  },
};

export function AuthProvider({ children }) {
  const state = useAppState();
  const [sessionUser, setSessionUser] = useState(() => (mode === "portal" ? store.read(SSO_KEY)?.ssoUser ?? null : authApi.getAccess()?.user ?? null));
  const [booting, setBooting] = useState(authApi.usesPasswordLogin && !authApi.getAccess());
  const [notice, setNotice] = useState(() => store.read(NOTICE_KEY));
  // Was the last session in this browser already idle for too long when the page opened?
  const [idleAtLoad] = useState(() => idleExpired(TIMEOUT_MS));

  // Keep React in step with the token holder (refresh failure = signed out)
  useEffect(() => authApi.onAccessChange((a) => setSessionUser(a?.user ?? null)), []);

  const showTimeoutNotice = useCallback(() => {
    store.write(NOTICE_KEY, TIMEOUT_NOTICE);
    setNotice(TIMEOUT_NOTICE);
  }, []);

  // Restore the session from the refresh cookie - unless it was left idle for too long
  useEffect(() => {
    if (!authApi.usesPasswordLogin || authApi.getAccess()) return;
    authApi
      .refresh()
      .then(async () => {
        if (!idleAtLoad) return;
        await authApi.logout("timeout");
        clearActivity();
        showTimeoutNotice();
      })
      .catch(() => {})
      .finally(() => setBooting(false));
  }, [idleAtLoad, showTimeoutNotice]);

  // Renew the access token a minute before it expires
  useEffect(() => {
    if (!authApi.usesPasswordLogin || !sessionUser) return;
    const a = authApi.getAccess();
    if (!a) return;
    const wait = Math.max(5_000, a.exp - Date.now() - 60_000);
    const t = setTimeout(() => authApi.refresh().catch(() => {}), wait);
    return () => clearTimeout(t);
  }, [sessionUser]);

  // In demo mode the account record lives in the app data: follow suspensions and edits
  const user = useMemo(() => {
    if (!sessionUser) return null;
    if (mode === "portal" || mode === "api") return sessionUser;
    const u = state.users.find((x) => x.id === sessionUser.id);
    return u && u.active ? u : null;
  }, [sessionUser, state.users]);

  useEffect(() => {
    if (mode === "demo" && sessionUser && !user) authApi.logout("suspended");
  }, [sessionUser, user]);

  const clearNotice = useCallback(() => {
    store.write(NOTICE_KEY, null);
    setNotice(null);
  }, []);

  const signIn = useCallback(
    async (email, password, rememberMe) => {
      const data = await authApi.login(email, password, rememberMe);
      markActive();
      clearNotice();
      return data.user;
    },
    [clearNotice]
  );

  const signInPortal = useCallback(async () => {
    const ssoUser = await portalSignIn();
    store.write(SSO_KEY, { ssoUser, at: Date.now() });
    markActive();
    setSessionUser(ssoUser);
    api.logAuth(ssoUser, "LOGIN_SSO");
  }, []);

  const signOut = useCallback(
    async (reason) => {
      if (mode === "portal") {
        if (user) api.logAuth(user, reason === "timeout" ? "SESSION_TIMEOUT" : "LOGOUT");
        await portalSignOut().catch(() => {});
        store.write(SSO_KEY, null);
        setSessionUser(null);
      } else {
        await authApi.logout(reason);
      }
      clearActivity();
      clearRoute(); // back to the plain address; the next user starts on their own home page
      if (reason === "timeout") showTimeoutNotice();
    },
    [user, showTimeoutNotice]
  );

  // SSO session kept in this tab but left idle for too long
  useEffect(() => {
    if (mode === "portal" && idleAtLoad && sessionUser) signOut("timeout");
    // run once on load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sign out after the idle time (tender 3.4.1 session control)
  const { secondsLeft, stayActive } = useIdleTimeout({
    enabled: !!user && !booting,
    timeoutMs: TIMEOUT_MS,
    warningMs: WARNING_MS,
    onTimeout: () => signOut("timeout"),
  });

  const value = useMemo(
    () => ({ user, booting, signIn, signInPortal, signOut, notice, clearNotice, mode }),
    [user, booting, signIn, signInPortal, signOut, notice, clearNotice]
  );
  return (
    <AuthContext.Provider value={value}>
      {children}
      {user && secondsLeft !== null && (
        <SessionTimeoutDialog secondsLeft={secondsLeft} onStay={stayActive} onSignOut={() => signOut()} />
      )}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
