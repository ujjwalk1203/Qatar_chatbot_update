import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from "react";
import { appConfig } from "../config/appConfig.js";
import { useAppState } from "../hooks/useAppState.js";
import { api } from "../services/api.js";
import { portalSignIn, portalSignOut } from "./portalAuth.js";
import * as authApi from "./authApi.js";

// Authentication state for the app.
//
// Password sign-in (VITE_AUTH_MODE=demo or api): the session is a short-lived
// JWT access token held in memory plus a refresh token in an httpOnly cookie.
// On page load (and after a language switch, which re-mounts the app) the
// session is restored silently with the refresh cookie, and the access token
// is renewed a minute before it expires.
//
// Single sign-on (VITE_AUTH_MODE=portal): Portal for ArcGIS / Azure AD.

const AuthContext = createContext(null);
const SSO_KEY = "cra-dms-session";
const NOTICE_KEY = "cra-dms-auth-notice";
const mode = appConfig.auth.mode;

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
  const idleTimer = useRef(null);

  // Keep React in step with the token holder (refresh failure = signed out)
  useEffect(() => authApi.onAccessChange((a) => setSessionUser(a?.user ?? null)), []);

  // Restore the session from the refresh cookie
  useEffect(() => {
    if (!authApi.usesPasswordLogin || authApi.getAccess()) return;
    authApi
      .refresh()
      .catch(() => {})
      .finally(() => setBooting(false));
  }, []);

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
      clearNotice();
      return data.user;
    },
    [clearNotice]
  );

  const signInPortal = useCallback(async () => {
    const ssoUser = await portalSignIn();
    store.write(SSO_KEY, { ssoUser, at: Date.now() });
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
      if (reason === "timeout") {
        const n = "You were signed out after a period of inactivity.";
        store.write(NOTICE_KEY, n);
        setNotice(n);
      }
    },
    [user]
  );

  // Session timeout after inactivity (tender 3.4.1 session control)
  useEffect(() => {
    if (!user) return;
    const ms = appConfig.auth.sessionTimeoutMinutes * 60_000;
    const reset = () => {
      clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => signOut("timeout"), ms);
    };
    const events = ["mousemove", "keydown", "pointerdown", "wheel"];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(idleTimer.current);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [user, signOut]);

  const value = useMemo(
    () => ({ user, booting, signIn, signInPortal, signOut, notice, clearNotice, mode }),
    [user, booting, signIn, signInPortal, signOut, notice, clearNotice]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
