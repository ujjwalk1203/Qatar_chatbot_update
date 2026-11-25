// In-browser stand-in for the DMS authentication API (VITE_AUTH_MODE=demo).
//
// It implements the same endpoints, request/response shapes and rules as the
// ASP.NET Core service in cra-dms-api (AuthController), so the React app is
// switched to the real server by setting VITE_AUTH_MODE=api - nothing else
// changes. Everything here is for demonstration: secrets and hashes live in
// this browser's storage. Real security is enforced by the server.
//
//   POST auth/login               { email, password, rememberMe } -> { accessToken, expiresIn, user }
//   POST auth/refresh             (refresh "cookie")              -> { accessToken, expiresIn, user }
//   POST auth/logout              { reason? }                     -> 204
//   POST auth/forgot-password     { email }                       -> 202 { resendAfterSeconds }
//   POST auth/verify-reset-code   { email, code }                 -> { resetToken, expiresIn }
//   POST auth/reset-password      { resetToken, newPassword }     -> 204
//   POST auth/change-password     Bearer, { currentPassword, newPassword } -> 204
//   GET  auth/me                  Bearer                          -> user
//   POST users                    Bearer (CRA_ADMIN), { name, email, role, operator, organisation } -> 201 user
//   PUT  users/{id}               Bearer (CRA_ADMIN), same body (e-mail not changed) -> 200 user
//   POST users/{id}/active        Bearer (CRA_ADMIN), { active } -> 204
//   POST users/{id}/send-reset-code  Bearer (CRA_ADMIN), { welcome } -> 202

import { appConfig } from "../config/appConfig.js";
import { getState, transact } from "../data/store.js";
import * as wf from "../services/workflow.js";
import { b64url, b64urlJson, b64urlDecodeToString, hmacSha256, hashPassword, verifyPassword, randomBytes, safeEqual, sha256Hex } from "./crypto.js";
import { passwordProblems } from "./passwordPolicy.js";

const cfg = appConfig.auth;
const DB_KEY = "cra-dms-auth-v1";
const JAR_KEY = "cra-dms-refresh-cookie";
const ISSUER = "cra-dms";
const AUDIENCE = "cra-dms-web";
const RESET_AUDIENCE = "cra-dms-reset";
const MIN = 60_000;
const LIMITS = {
  accessMinutes: cfg.accessTokenMinutes,
  refreshDays: cfg.refreshTokenDays,
  sessionHours: 12, // refresh lifetime when "keep me signed in" is off
  codeMinutes: 10,
  adminCodeHours: 24,
  codeAttempts: 5,
  resendSeconds: 60,
  lockAfter: 5,
  lockMinutes: 15,
  reuseGraceSeconds: 30,
};

// ---------- storage ----------
function loadDb() {
  try {
    const db = JSON.parse(window.localStorage.getItem(DB_KEY) || "null");
    if (db?.secret) return db;
  } catch {
    /* fall through */
  }
  return { secret: b64url(randomBytes(32)), creds: {}, lock: {}, codes: {}, refresh: {}, outbox: [] };
}
let db = loadDb();
const save = () => {
  try {
    window.localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch {
    /* storage full / private mode */
  }
};
save();

// The browser would keep the refresh token in an httpOnly cookie set by the
// API. Here it is kept the way that cookie would behave: persistent when
// "keep me signed in" is ticked, otherwise only for this browser session.
const jar = {
  get: () => {
    try {
      return window.sessionStorage.getItem(JAR_KEY) || window.localStorage.getItem(JAR_KEY);
    } catch {
      return null;
    }
  },
  set: (token, persistent) => {
    try {
      jar.clear();
      (persistent ? window.localStorage : window.sessionStorage).setItem(JAR_KEY, token);
    } catch {
      /* ignore */
    }
  },
  clear: () => {
    try {
      window.localStorage.removeItem(JAR_KEY);
      window.sessionStorage.removeItem(JAR_KEY);
    } catch {
      /* ignore */
    }
  },
};

/** Forget all demo passwords, locks, codes and sessions. */
export function resetMockAuth() {
  db = { secret: b64url(randomBytes(32)), creds: {}, lock: {}, codes: {}, refresh: {}, outbox: [] };
  jar.clear();
  save();
}

/** Last demo e-mail sent to an address (shown on the sign-in page in demo mode only). */
export function demoInbox(email) {
  const to = (email || "").trim().toLowerCase();
  return db.outbox.filter((m) => m.to === to && Date.now() - new Date(m.ts) < 30 * MIN).at(-1) || null;
}

// ---------- helpers ----------
const now = () => Date.now();
const reply = (status, body = null) => ({ status, body });
const fail = (status, code, message, extra = {}) => reply(status, { code, message, ...extra });
const findUser = (email) => getState().users.find((u) => u.email.toLowerCase() === (email || "").trim().toLowerCase());
const userById = (id) => getState().users.find((u) => u.id === id);
const userDto = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, operator: u.operator || null, organisation: u.organisation || null });

let demoCred = null;
async function credentialOf(u) {
  if (db.creds[u.id]) return db.creds[u.id];
  if (u.mustSetPassword) return null; // created by an administrator: must set a password with a code first
  if (!demoCred) demoCred = await hashPassword(cfg.demoPassword);
  return demoCred;
}

let dummyCred = null;
async function burnTime(password) {
  // Same work as a real check, so response time does not reveal unknown e-mails
  if (!dummyCred) dummyCred = await hashPassword("dummy-password-for-timing");
  await verifyPassword(password || "", dummyCred);
}

const audit = (user, action, details = "", entityId) =>
  transact((d) => wf.audit(d, user, action, "Session", entityId ?? user?.id ?? "", details));

// ---------- JWT (HS256) ----------
async function signJwt(payload) {
  const head = b64urlJson({ alg: "HS256", typ: "JWT" });
  const body = b64urlJson(payload);
  const sig = b64url(await hmacSha256(db.secret, `${head}.${body}`));
  return `${head}.${body}.${sig}`;
}

async function verifyJwt(token, audience) {
  const parts = (token || "").split(".");
  if (parts.length !== 3) return null;
  const sig = b64url(await hmacSha256(db.secret, `${parts[0]}.${parts[1]}`));
  if (!safeEqual(sig, parts[2])) return null;
  try {
    const p = JSON.parse(b64urlDecodeToString(parts[1]));
    if (p.iss !== ISSUER || p.aud !== audience || !(p.exp * 1000 > now())) return null;
    return p;
  } catch {
    return null;
  }
}

async function accessTokenFor(u) {
  const iat = Math.floor(now() / 1000);
  const exp = iat + LIMITS.accessMinutes * 60;
  const claims = { iss: ISSUER, aud: AUDIENCE, sub: u.id, name: u.name, email: u.email, role: u.role, iat, nbf: iat, exp, jti: b64url(randomBytes(9)) };
  if (u.operator) claims.op = u.operator;
  if (u.organisation) claims.org = u.organisation;
  return { accessToken: await signJwt(claims), expiresIn: exp - iat };
}

async function bearerUser(token) {
  const p = await verifyJwt(token, AUDIENCE);
  const u = p && userById(p.sub);
  return u && u.active ? u : null;
}

// ---------- sessions ----------
async function startSession(u, remember) {
  const token = b64url(randomBytes(32));
  const hash = await sha256Hex(token);
  const ttl = remember ? LIMITS.refreshDays * 24 * 60 * MIN : LIMITS.sessionHours * 60 * MIN;
  db.refresh[hash] = { userId: u.id, remember: !!remember, createdAt: now(), exp: now() + ttl, revokedAt: null, reason: null, replacedBy: null };
  // drop expired records so the demo store stays small
  for (const [h, r] of Object.entries(db.refresh)) if (r.exp < now() - 24 * 60 * MIN) delete db.refresh[h];
  save();
  jar.set(token, remember);
  return { ...(await accessTokenFor(u)), user: userDto(u) };
}

function revokeAll(userId, reason, exceptHash = null) {
  for (const [h, r] of Object.entries(db.refresh)) if (r.userId === userId && !r.revokedAt && h !== exceptHash) Object.assign(r, { revokedAt: now(), reason });
  save();
}

// ---------- reset codes ----------
async function issueCode(u, { minutes, kind }) {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  const code = String(n[0] % 1_000_000).padStart(6, "0");
  db.codes[u.id] = { hash: await sha256Hex(`${u.id}:${code}`), exp: now() + minutes * MIN, attempts: 0, sentAt: now(), rid: b64url(randomBytes(12)), verifiedAt: null, usedAt: null };
  save();
  const valid = minutes >= 60 ? `${minutes / 60} hours` : `${minutes} minutes`;
  const validAr = minutes >= 60 ? `${minutes / 60} ساعة` : `${minutes} دقائق`;
  const intro =
    kind === "welcome"
      ? "A CRA administrator has created your Duct Management System account. Use this code on the sign-in page (Forgot password?) to set your password:"
      : kind === "admin"
        ? "A CRA administrator has asked for your Duct Management System password to be reset. Use this code on the sign-in page (Forgot password?) to set a new password:"
        : "Use this code to reset your Duct Management System password:";
  const body =
    `Dear ${u.name},\n\n${intro}\n\n    ${code}\n\nThe code is valid for ${valid} and can be used once. If you did not ask for it, ignore this e-mail - your password has not changed.\n\n` +
    `عزيزي/عزيزتي ${u.name}،\n\nاستخدم هذا الرمز لتعيين كلمة مرور نظام إدارة القنوات: ${code}\nالرمز صالح لمدة ${validAr} ولمرة واحدة. إذا لم تطلبه فتجاهل هذه الرسالة.\n\nCRA Duct Management`;
  const subject = "CRA DMS: your password code / رمز كلمة المرور";
  db.outbox.push({ to: u.email.toLowerCase(), ts: new Date().toISOString(), subject, body, code });
  db.outbox = db.outbox.slice(-30);
  save();
  // The e-mail log in the app keeps a copy without the code
  transact((d) => wf.recordEmail(d, { to: [u.email], subject, body: body.replaceAll(code, "••••••"), template: "PASSWORD_CODE" }));
}

function sendPasswordChanged(u) {
  const when = new Date().toLocaleString("en-GB");
  transact((d) =>
    wf.recordEmail(d, {
      to: [u.email],
      subject: "CRA DMS: your password was changed / تم تغيير كلمة المرور",
      body: `Dear ${u.name},\n\nYour Duct Management System password was changed on ${when}. If this was not you, contact the CRA DMS administrator immediately.\n\nتم تغيير كلمة مرور حسابك في نظام إدارة القنوات. إذا لم تقم بذلك فتواصل مع مسؤول النظام فورًا.\n\nCRA Duct Management`,
      template: "PASSWORD_CHANGED",
    })
  );
}

async function setPassword(u, newPassword) {
  const problems = passwordProblems(newPassword, { email: u.email });
  if (problems.length) return fail(400, "WEAK_PASSWORD", "The password does not meet the policy.", { errors: problems });
  const current = await credentialOf(u);
  if (current && (await verifyPassword(newPassword, current))) return fail(400, "SAME_PASSWORD", "Choose a password you have not used for this account.");
  db.creds[u.id] = { ...(await hashPassword(newPassword)), changedAt: new Date().toISOString() };
  delete db.lock[u.id];
  save();
  if (u.mustSetPassword) transact((d) => wf.markPasswordSet(d, u.id));
  return null;
}

async function adminFrom(bearer) {
  const admin = await bearerUser(bearer);
  if (!admin) return fail(401, "UNAUTHORIZED", "Sign in again.");
  if (admin.role !== "CRA_ADMIN") return fail(403, "FORBIDDEN", "Only the CRA system administrator can do this.");
  return admin;
}

// ---------- endpoints ----------
const routes = {
  async "POST auth/login"({ email, password, rememberMe }) {
    const u = findUser(email);
    if (!u || !email || !password) {
      await burnTime(password);
      audit(null, "LOGIN_FAILED", (email || "").slice(0, 80), email || "");
      return fail(401, "INVALID_CREDENTIALS", "Incorrect e-mail or password.");
    }
    const lock = db.lock[u.id];
    if (lock?.until > now()) return fail(423, "LOCKED_OUT", "Too many failed attempts.", { lockedUntil: new Date(lock.until).toISOString() });
    const ok = await verifyPassword(password, await credentialOf(u));
    if (!ok) {
      const failed = (lock?.until && lock.until <= now() ? 0 : lock?.failed || 0) + 1;
      if (failed >= LIMITS.lockAfter) {
        db.lock[u.id] = { failed: 0, until: now() + LIMITS.lockMinutes * MIN };
        save();
        audit(u, "ACCOUNT_LOCKED", `${LIMITS.lockAfter} failed sign-ins`);
        return fail(423, "LOCKED_OUT", "Too many failed attempts.", { lockedUntil: new Date(db.lock[u.id].until).toISOString() });
      }
      db.lock[u.id] = { failed, until: null };
      save();
      audit(u, "LOGIN_FAILED", "");
      return fail(401, "INVALID_CREDENTIALS", "Incorrect e-mail or password.");
    }
    if (!u.active) return fail(403, "ACCOUNT_DISABLED", "This account is suspended.");
    delete db.lock[u.id];
    const session = await startSession(u, rememberMe);
    audit(u, "LOGIN", rememberMe ? "remember me" : "");
    return reply(200, session);
  },

  async "POST auth/refresh"() {
    const token = jar.get();
    if (!token) return fail(401, "NO_SESSION", "Not signed in.");
    const hash = await sha256Hex(token);
    const rec = db.refresh[hash];
    if (!rec) {
      jar.clear();
      return fail(401, "INVALID_REFRESH", "Session not found.");
    }
    if (rec.revokedAt) {
      if (rec.reason === "rotated" && now() - rec.revokedAt < LIMITS.reuseGraceSeconds * 1000) return fail(401, "REFRESH_RACE", "Session was just renewed.");
      if (rec.reason === "rotated") {
        // An old token came back: treat as theft and end every session of the user
        revokeAll(rec.userId, "reuse");
        audit(userById(rec.userId), "TOKEN_REUSE", "all sessions ended");
      }
      jar.clear();
      return fail(401, "INVALID_REFRESH", "Session ended.");
    }
    const u = userById(rec.userId);
    if (rec.exp < now() || !u || !u.active) {
      jar.clear();
      return fail(401, "INVALID_REFRESH", "Session expired.");
    }
    const session = await startSession(u, rec.remember);
    Object.assign(rec, { revokedAt: now(), reason: "rotated", replacedBy: await sha256Hex(jar.get()) });
    save();
    return reply(200, session);
  },

  async "POST auth/logout"({ reason } = {}) {
    const token = jar.get();
    if (token) {
      const rec = db.refresh[await sha256Hex(token)];
      if (rec && !rec.revokedAt) {
        Object.assign(rec, { revokedAt: now(), reason: "logout" });
        save();
        audit(userById(rec.userId), reason === "timeout" ? "SESSION_TIMEOUT" : "LOGOUT", "");
      }
    }
    jar.clear();
    return reply(204);
  },

  async "POST auth/forgot-password"({ email }) {
    const u = findUser(email);
    if (u && u.active) {
      const prev = db.codes[u.id];
      if (!prev || now() - prev.sentAt >= LIMITS.resendSeconds * 1000 || prev.usedAt) {
        await issueCode(u, { minutes: LIMITS.codeMinutes, kind: "self" });
        audit(u, "PASSWORD_RESET_REQUESTED", "");
      }
    }
    // Same answer whether or not the address has an account
    return reply(202, { resendAfterSeconds: LIMITS.resendSeconds });
  },

  async "POST auth/verify-reset-code"({ email, code }) {
    const u = findUser(email);
    const rec = u && db.codes[u.id];
    if (!rec) return fail(400, "INVALID_CODE", "The code is not correct.");
    if (rec.usedAt || rec.exp < now() || rec.attempts >= LIMITS.codeAttempts) return fail(400, "CODE_EXPIRED", "The code has expired. Ask for a new one.");
    const ok = safeEqual(await sha256Hex(`${u.id}:${String(code || "").trim()}`), rec.hash);
    if (!ok) {
      rec.attempts += 1;
      save();
      audit(u, "RESET_CODE_FAILED", "");
      const left = LIMITS.codeAttempts - rec.attempts;
      return left > 0 ? fail(400, "INVALID_CODE", "The code is not correct.", { attemptsLeft: left }) : fail(400, "CODE_EXPIRED", "Too many wrong codes. Ask for a new one.");
    }
    rec.verifiedAt = now();
    save();
    const iat = Math.floor(now() / 1000);
    const resetToken = await signJwt({ iss: ISSUER, aud: RESET_AUDIENCE, sub: u.id, purpose: "pwd-reset", rid: rec.rid, iat, exp: iat + 10 * 60 });
    return reply(200, { resetToken, expiresIn: 600 });
  },

  async "POST auth/reset-password"({ resetToken, newPassword }) {
    const p = await verifyJwt(resetToken, RESET_AUDIENCE);
    const u = p && userById(p.sub);
    const rec = u && db.codes[u.id];
    if (!p || p.purpose !== "pwd-reset" || !u || !rec || rec.rid !== p.rid || rec.usedAt || !rec.verifiedAt) {
      return fail(400, "INVALID_RESET_TOKEN", "This reset session has expired. Start again.");
    }
    const problem = await setPassword(u, newPassword);
    if (problem) return problem;
    rec.usedAt = now();
    save();
    revokeAll(u.id, "password-reset");
    sendPasswordChanged(u);
    audit(u, "PASSWORD_RESET", "");
    return reply(204);
  },

  async "POST auth/change-password"({ currentPassword, newPassword }, bearer) {
    const u = await bearerUser(bearer);
    if (!u) return fail(401, "UNAUTHORIZED", "Sign in again.");
    if (!(await verifyPassword(currentPassword || "", await credentialOf(u)))) return fail(400, "INVALID_CURRENT_PASSWORD", "The current password is not correct.");
    const problem = await setPassword(u, newPassword);
    if (problem) return problem;
    const mine = jar.get();
    revokeAll(u.id, "password-change", mine ? await sha256Hex(mine) : null); // other devices sign out
    sendPasswordChanged(u);
    audit(u, "PASSWORD_CHANGED", "");
    return reply(204);
  },

  async "GET auth/me"(_, bearer) {
    const u = await bearerUser(bearer);
    return u ? reply(200, userDto(u)) : fail(401, "UNAUTHORIZED", "Sign in again.");
  },

  async "POST users"(body, bearer) {
    const admin = await adminFrom(bearer);
    if (admin.status) return admin;
    let saved;
    try {
      saved = transact((d) => wf.saveUser(d, admin, { name: body.name, email: body.email, role: body.role, operator: body.operator || null, organisation: body.organisation || null }));
    } catch (e) {
      return fail(e.message.startsWith("Another user") ? 409 : 400, e.message.startsWith("Another user") ? "EMAIL_TAKEN" : "INVALID_USER", e.message);
    }
    const u = userById(saved.id);
    await issueCode(u, { minutes: LIMITS.adminCodeHours * 60, kind: "welcome" });
    return reply(201, { ...userDto(u), active: true, mustSetPassword: true });
  },

  async "PUT users/:id"(body, bearer, params) {
    const admin = await adminFrom(bearer);
    if (admin.status) return admin;
    const u = userById(params.id);
    if (!u) return fail(404, "NOT_FOUND", "User not found.");
    try {
      transact((d) => wf.saveUser(d, admin, { ...u, name: body.name, role: body.role, operator: body.operator || null, organisation: body.organisation || null }));
    } catch (e) {
      return fail(400, "INVALID_USER", e.message);
    }
    const v = userById(u.id);
    return reply(200, { ...userDto(v), active: v.active, mustSetPassword: !!v.mustSetPassword });
  },

  async "POST users/:id/active"({ active }, bearer, params) {
    const admin = await adminFrom(bearer);
    if (admin.status) return admin;
    const u = userById(params.id);
    if (!u) return fail(404, "NOT_FOUND", "User not found.");
    if (u.id === admin.id && !active) return fail(400, "SELF_SUSPEND", "You cannot suspend your own account.");
    transact((d) => wf.setUserActive(d, admin, u.id, !!active));
    if (!active) revokeAll(u.id, "suspended");
    return reply(204);
  },

  async "POST users/:id/send-reset-code"({ welcome } = {}, bearer, params) {
    const admin = await adminFrom(bearer);
    if (admin.status) return admin;
    const u = userById(params.id);
    if (!u) return fail(404, "NOT_FOUND", "User not found.");
    if (!u.active) return fail(400, "ACCOUNT_DISABLED", "This account is suspended.");
    await issueCode(u, { minutes: LIMITS.adminCodeHours * 60, kind: welcome ? "welcome" : "admin" });
    transact((d) => wf.audit(d, admin, "SEND_RESET_CODE", "User", u.email, welcome ? "new account" : ""));
    return reply(202, { resendAfterSeconds: LIMITS.resendSeconds });
  },
};

/** Entry point used by authApi.js in demo mode. */
export async function handleMock(method, path, body, bearer) {
  await new Promise((r) => setTimeout(r, 160)); // network-like delay
  for (const [route, fn] of Object.entries(routes)) {
    const [m, pattern] = route.split(" ");
    if (m !== method) continue;
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
    const match = path.match(re);
    if (match) return fn(body || {}, bearer, match.groups || {});
  }
  return fail(404, "NOT_FOUND", `No route ${method} ${path}`);
}
