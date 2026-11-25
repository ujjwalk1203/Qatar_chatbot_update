// Client for the DMS authentication API.
//
// - VITE_AUTH_MODE=api : calls the ASP.NET Core API (cra-dms-api) at
//   {apiBaseUrl}/api/... with credentials, so the httpOnly refresh cookie is
//   sent and received by the browser (JavaScript never sees it).
// - VITE_AUTH_MODE=demo: same endpoints, served by mockAuthServer.js.
//
// The access token (JWT, 15 min) is kept in memory only - not in localStorage -
// so a script injected into the page cannot read a long-lived credential.
// It is renewed silently before it expires; authFetch() attaches it to API
// calls and retries once after a refresh when a call returns 401.

import { appConfig } from "../config/appConfig.js";
import { b64urlDecodeToString } from "./crypto.js";

const { mode, apiBaseUrl } = appConfig.auth;
export const usesPasswordLogin = mode === "demo" || mode === "api";
export const isDemoAuth = mode === "demo";

export class AuthError extends Error {
  constructor(status, body) {
    super(body?.message || body?.code || `HTTP ${status}`);
    this.status = status;
    this.code = body?.code || (status === 0 ? "NETWORK" : status === 429 ? "TOO_MANY_REQUESTS" : "ERROR");
    this.data = body || {};
  }
}

async function call(path, { method = "POST", body, token } = {}) {
  let res;
  if (mode === "api") {
    try {
      const r = await fetch(`${apiBaseUrl}/api/${path}`, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      let data = null;
      try {
        data = await r.json();
      } catch {
        /* 204 / empty body */
      }
      res = { status: r.status, body: data };
    } catch {
      res = { status: 0, body: { code: "NETWORK", message: "The sign-in service cannot be reached." } };
    }
  } else {
    const { handleMock } = await import("./mockAuthServer.js");
    res = await handleMock(method, path, body, token);
  }
  if (res.status >= 400 || res.status === 0) throw new AuthError(res.status, res.body);
  return res.body;
}

// ---------- access token in memory ----------
let access = null; // { token, exp (ms), claims }
const listeners = new Set();

export function decodeJwt(token) {
  try {
    return JSON.parse(b64urlDecodeToString(token.split(".")[1]));
  } catch {
    return null;
  }
}

function setAccess(data) {
  if (data?.accessToken) {
    const claims = decodeJwt(data.accessToken);
    access = { token: data.accessToken, claims, exp: claims?.exp ? claims.exp * 1000 : Date.now() + (data.expiresIn || 900) * 1000, user: data.user };
  } else access = null;
  listeners.forEach((l) => l(access));
}

export const getAccess = () => access;
export const getAccessToken = () => access?.token ?? null;
export function onAccessChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---------- endpoints ----------
export async function login(email, password, rememberMe) {
  const data = await call("auth/login", { body: { email: email.trim(), password, rememberMe: !!rememberMe } });
  setAccess(data);
  return data;
}

let refreshing = null;
/** Renew the access token with the refresh cookie. Concurrent callers share one request. */
export function refresh() {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const data = await call("auth/refresh");
        setAccess(data);
        return data;
      } catch (e) {
        // Another tab renewed the session a moment ago: wait for its new cookie and try once more
        if (e.code === "REFRESH_RACE") {
          await new Promise((r) => setTimeout(r, 900));
          const data = await call("auth/refresh");
          setAccess(data);
          return data;
        }
        throw e;
      }
    })()
      .catch((e) => {
        if (e.status === 401) setAccess(null);
        throw e;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

export async function logout(reason) {
  try {
    await call("auth/logout", { body: { reason } });
  } catch {
    /* already signed out on the server */
  }
  setAccess(null);
}

export const forgotPassword = (email) => call("auth/forgot-password", { body: { email: email.trim() } });
export const verifyResetCode = (email, code) => call("auth/verify-reset-code", { body: { email: email.trim(), code: code.trim() } });
export const resetPassword = (resetToken, newPassword) => call("auth/reset-password", { body: { resetToken, newPassword } });

async function withToken(fn) {
  if (!access || access.exp - Date.now() < 15_000) await refresh();
  try {
    return await fn(access.token);
  } catch (e) {
    if (e.status !== 401) throw e;
    await refresh();
    return fn(access.token);
  }
}

export const changePassword = (currentPassword, newPassword) =>
  withToken((token) => call("auth/change-password", { body: { currentPassword, newPassword }, token }));
export const me = () => withToken((token) => call("auth/me", { method: "GET", token }));
export const adminSendResetCode = (userId, { welcome = false } = {}) =>
  withToken((token) => call(`users/${encodeURIComponent(userId)}/send-reset-code`, { body: { welcome }, token }));

// Account administration (CRA system administrator). New accounts get a code by e-mail to set their password.
const userBody = (u) => ({ name: u.name, email: u.email, role: u.role, operator: u.operator || null, organisation: u.organisation || null });
export const adminCreateUser = (u) => withToken((token) => call("users", { body: userBody(u), token }));
export const adminUpdateUser = (id, u) => withToken((token) => call(`users/${encodeURIComponent(id)}`, { method: "PUT", body: userBody(u), token }));
export const adminSetActive = (id, active) => withToken((token) => call(`users/${encodeURIComponent(id)}/active`, { body: { active }, token }));

/**
 * fetch() for other DMS API calls: adds the Bearer token and, on 401, renews
 * the session once and retries. Use it when services/api.js moves to REST.
 */
export async function authFetch(url, options = {}) {
  const send = () => fetch(url, { ...options, credentials: "include", headers: { ...(options.headers || {}), ...(access ? { Authorization: `Bearer ${access.token}` } : {}) } });
  if (!access || access.exp - Date.now() < 15_000) await refresh().catch(() => {});
  let res = await send();
  if (res.status === 401) {
    await refresh();
    res = await send();
  }
  return res;
}

/** Demo mode only: the last e-mail "sent" to an address, so the code can be read on screen. */
export async function demoInbox(email) {
  if (!isDemoAuth) return null;
  const m = await import("./mockAuthServer.js");
  return m.demoInbox(email);
}

export async function resetDemoAuth() {
  if (!isDemoAuth) return;
  const m = await import("./mockAuthServer.js");
  m.resetMockAuth();
  setAccess(null);
}
