export const CORS = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-signature, x-request-id, x-admin-reveal, x-admin-mask",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  Vary: "Origin",
};

const PBKDF2_ITERATIONS = 100000;

export function json(data, status = 200, extra) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}

export function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function bearer(request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

export function secret(env, name) {
  const value = env && env[name] != null ? String(env[name]).trim() : "";
  if (!value || value === "disabled" || value === "unset") return "";
  return value;
}

export async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw fail("JSON inválido", 400);
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function addMs(ms) {
  return new Date(Date.now() + ms).toISOString();
}

export function bytesToHex(bytes) {
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(hex) {
  const clean = String(hex || "");
  if (!clean || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const value = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(value)) return null;
    out[i] = value;
  }
  return out;
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacHex(secretValue, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secretValue),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(signature));
}

export function timingSafeEqual(left, right) {
  const a = hexToBytes(left);
  const b = hexToBytes(right);
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return bytesToHex(data);
}

export function b64url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function unb64url(value) {
  const padded = String(value || "").replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function parseJson(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function appBase(env) {
  return String(secret(env, "READEDY_APP_URL") || "https://readedy.vercel.app").replace(/\/$/, "");
}

export function allowedRedirect(env, raw) {
  const fallback = appBase(env) + "/";
  if (!raw) return fallback;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return fallback;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return fallback;
  const host = url.hostname;
  const appHost = new URL(fallback).hostname;
  const local = host === "localhost" || host === "127.0.0.1";
  if (host === appHost || local) return url.toString();
  return fallback;
}

export function originAllowed(env, origin) {
  if (!origin) return false;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const appHost = new URL(appBase(env)).hostname;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  return url.hostname === appHost || local;
}

export function corsHeaders(request, env) {
  const headers = { ...CORS };
  const origin = request.headers.get("Origin") || "";
  if (originAllowed(env, origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

export function applyCors(request, env, response) {
  const headers = new Headers(response.headers);
  const cors = corsHeaders(request, env);
  Object.keys(cors).forEach((key) => headers.set(key, cors[key]));
  if (!cors["Access-Control-Allow-Origin"]) headers.delete("Access-Control-Allow-Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function pbkdf2Hex(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(salt),
      iterations,
    },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function hashPassword(password, pepper) {
  const salt = randomToken(16);
  const hash = await pbkdf2Hex(`${pepper}:${password}`, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt}$${hash}`;
}

export async function verifyPassword(password, stored, pepper) {
  const parts = String(stored || "").split("$");
  if (!pepper || !password) return false;
  if (parts[0] === "hmac" && parts[1] && parts[2]) {
    const actual = await hmacHex(pepper, `${parts[1]}:${password}`);
    return timingSafeEqual(actual, parts[2]);
  }
  if (parts[0] === "pbkdf2" && parts[1] && parts[2] && parts[3]) {
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS) return false;
    const actual = await pbkdf2Hex(`${pepper}:${password}`, parts[2], iterations);
    return timingSafeEqual(actual, parts[3]);
  }
  return false;
}

export function passwordNeedsRehash(stored) {
  return !String(stored || "").startsWith("pbkdf2$");
}
