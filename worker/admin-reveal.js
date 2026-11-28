import { isPanelAdmin } from "./admin-access.js";
import { userFromRequest } from "./auth.js";
import { execute, one } from "./db.js";
import {
  addMs,
  fail,
  hmacHex,
  json,
  nowIso,
  randomToken,
  readJson,
  secret,
  sha256Hex,
  timingSafeEqual,
} from "./http.js";

const REVEAL_KEY = "admin_email_reveal";
const REVEAL_MS = 8 * 60 * 60 * 1000;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const ATTEMPT_MAX = 8;

function maskEmail(email) {
  const value = String(email || "").trim();
  const at = value.indexOf("@");
  if (at <= 0) return value ? "••••" : "";
  const name = value.slice(0, at);
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : "";
  return `${name.slice(0, 1)}•••@${(host.slice(0, 1) || "•")}•••${tld}`;
}

function maskLabel(value) {
  const text = String(value || "");
  if (!text || !text.includes("@")) return text;
  return maskEmail(text);
}

export function maskAccountRows(rows) {
  return (rows || []).map((row) => ({
    ...row,
    email: maskEmail(row.email),
    display_name: maskLabel(row.display_name),
  }));
}

async function ensureRevealStore(env) {
  await execute(
    env,
    `CREATE TABLE IF NOT EXISTS admin_reveal_grants (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  );
  await execute(
    env,
    `CREATE TABLE IF NOT EXISTS admin_reveal_attempts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  );
}

async function hashRevealPassword(password, pepper) {
  const salt = randomToken(16);
  const hash = await hmacHex(pepper, `${salt}:${password}`);
  return `hmac$${salt}$${hash}`;
}

async function passwordMatches(password, stored, pepper) {
  const [kind, salt, hash] = String(stored || "").split("$");
  if (kind !== "hmac" || !salt || !hash || !pepper) return false;
  const actual = await hmacHex(pepper, `${salt}:${password}`);
  return timingSafeEqual(actual, hash);
}

async function storedPassword(env) {
  const row = await one(env, "SELECT value FROM billing_settings WHERE key = ?", [REVEAL_KEY]);
  if (row && row.value) return row.value;
  const password = secret(env, "ADMIN_REVEAL_PASSWORD");
  const pepper = secret(env, "AUTH_SECRET");
  if (!password || !pepper) return "";
  const stored = await hashRevealPassword(password, pepper);
  await execute(
    env,
    `INSERT INTO billing_settings (key, value, is_secret, updated_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(key) DO NOTHING`,
    [REVEAL_KEY, stored, nowIso()],
  );
  const saved = await one(env, "SELECT value FROM billing_settings WHERE key = ?", [REVEAL_KEY]);
  return saved ? saved.value : stored;
}

export async function emailsUnlocked(request, env, user) {
  const token = String(request.headers.get("x-admin-reveal") || "");
  if (!token || !isPanelAdmin(user)) return false;
  await ensureRevealStore(env);
  const row = await one(
    env,
    "SELECT expires_at FROM admin_reveal_grants WHERE token_hash = ?",
    [await sha256Hex(token)],
  );
  return !!(row && String(row.expires_at) > nowIso());
}

async function tooManyAttempts(env, userId) {
  const since = new Date(Date.now() - ATTEMPT_WINDOW_MS).toISOString();
  const row = await one(
    env,
    "SELECT COUNT(*) AS total FROM admin_reveal_attempts WHERE user_id = ? AND created_at > ?",
    [userId, since],
  );
  return Number(row && row.total) >= ATTEMPT_MAX;
}

export async function handleAdminReveal(request, env) {
  if (request.method !== "POST") throw fail("Method not allowed", 405);
  const user = await userFromRequest(request, env);
  if (!user) throw fail("Faça login para usar o painel", 401);
  if (!isPanelAdmin(user)) throw fail("Esta conta não pode abrir o painel", 403);
  await ensureRevealStore(env);
  if (await tooManyAttempts(env, user.id)) {
    throw fail("Muitas tentativas. Espere alguns minutos.", 429);
  }
  const body = await readJson(request);
  const password = String(body.password || "");
  const pepper = secret(env, "AUTH_SECRET");
  const stored = await storedPassword(env);
  if (!stored || !pepper) throw fail("Senha do painel ainda não foi configurada.", 503);
  const ok = password && (await passwordMatches(password, stored, pepper));
  if (!ok) {
    await execute(
      env,
      "INSERT INTO admin_reveal_attempts (id, user_id, created_at) VALUES (?, ?, ?)",
      [crypto.randomUUID(), user.id, nowIso()],
    );
    throw fail("Senha incorreta", 401);
  }
  const token = randomToken(32);
  const expiresAt = addMs(REVEAL_MS);
  await execute(
    env,
    "INSERT INTO admin_reveal_grants (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [await sha256Hex(token), user.id, expiresAt, nowIso()],
  );
  return json({ token, expires_at: expiresAt });
}

export async function handleAdminConceal(request, env) {
  if (request.method !== "POST") throw fail("Method not allowed", 405);
  const user = await userFromRequest(request, env);
  if (!user || !isPanelAdmin(user)) throw fail("Forbidden", 403);
  const token = String(request.headers.get("x-admin-reveal") || "");
  if (!token) return json({ ok: true });
  await ensureRevealStore(env);
  await execute(env, "DELETE FROM admin_reveal_grants WHERE token_hash = ?", [await sha256Hex(token)]);
  return json({ ok: true });
}
