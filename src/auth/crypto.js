// Small crypto helpers for the in-browser mock auth service (demo mode only;
// in production the ASP.NET Core API does all of this on the server).
//
// Web Crypto (crypto.subtle) is used when the page is a secure context
// (https or localhost). On a plain-http intranet server it is not available,
// so SHA-256 / HMAC fall back to a small JavaScript implementation.

const enc = new TextEncoder();
const subtle = typeof crypto !== "undefined" && crypto.subtle ? crypto.subtle : null;

export const toBytes = (s) => (typeof s === "string" ? enc.encode(s) : s);

export function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function b64url(bytes) {
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecodeToString(s) {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export const b64urlJson = (obj) => b64url(enc.encode(JSON.stringify(obj)));

export function hex(bytes) {
  return [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two strings of equal length. */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---- SHA-256 (fallback implementation, FIPS 180-4) ----
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256js(data) {
  const msg = toBytes(data);
  const l = msg.length;
  const withPad = new Uint8Array(((l + 9 + 63) >> 6) << 6);
  withPad.set(msg);
  withPad[l] = 0x80;
  const bits = l * 8;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 4, bits >>> 0);
  dv.setUint32(withPad.length - 8, Math.floor(bits / 2 ** 32));
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  H.forEach((v, i) => odv.setUint32(i * 4, v));
  return out;
}

export async function sha256(data) {
  if (subtle) return new Uint8Array(await subtle.digest("SHA-256", toBytes(data)));
  return sha256js(data);
}

export async function sha256Hex(data) {
  return hex(await sha256(data));
}

export async function hmacSha256(key, data) {
  const k = toBytes(key);
  const msg = toBytes(data);
  if (subtle) {
    const ck = await subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await subtle.sign("HMAC", ck, msg));
  }
  // HMAC (RFC 2104) on top of the fallback SHA-256
  let block = k.length > 64 ? sha256js(k) : k;
  const padded = new Uint8Array(64);
  padded.set(block);
  const ipad = padded.map((x) => x ^ 0x36);
  const opad = padded.map((x) => x ^ 0x5c);
  const inner = new Uint8Array(64 + msg.length);
  inner.set(ipad);
  inner.set(msg, 64);
  const ih = sha256js(inner);
  const outer = new Uint8Array(64 + 32);
  outer.set(opad);
  outer.set(ih, 64);
  return sha256js(outer);
}

async function derive(password, salt, rounds, alg) {
  if (alg === "pbkdf2-sha256") {
    const key = await subtle.importKey("raw", toBytes(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: toBytes(salt), iterations: rounds }, key, 256);
    return b64url(new Uint8Array(bits));
  }
  let h = await hmacSha256(password, salt);
  for (let i = 1; i < rounds; i++) h = await hmacSha256(password, h);
  return b64url(h);
}

/**
 * Password hash for the demo store: PBKDF2-SHA256 with Web Crypto, or an
 * HMAC chain when Web Crypto is not available (plain-http page). The
 * algorithm, salt and round count are stored with each hash.
 */
export async function hashPassword(password) {
  const alg = subtle ? "pbkdf2-sha256" : "hmac-chain-sha256";
  const rounds = subtle ? 120000 : 2000;
  const salt = b64url(randomBytes(16));
  return { alg, salt, rounds, hash: await derive(password, salt, rounds, alg) };
}

export async function verifyPassword(password, record) {
  if (!record) return false;
  if (record.alg === "pbkdf2-sha256" && !subtle) return false; // made on https, page now on http
  return safeEqual(await derive(password, record.salt, record.rounds, record.alg), record.hash);
}
