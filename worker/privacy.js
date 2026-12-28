import { PANEL_EMAIL } from "./admin-access.js";
import { fail, json, readJson, secret } from "./http.js";

const FROM = "ReadEdy <acesso@mail.edvaldoprieto.com.br>";
const hits = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_HITS = 5;

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
}

function tooMany(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_HITS) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function handlePrivacyContact(request, env) {
  if (request.method !== "POST") throw fail("Method not allowed", 405);
  if (tooMany(clientIp(request))) throw fail("Muitos pedidos. Tente de novo mais tarde.", 429);
  const body = await readJson(request);
  const email = String(body.email || "").trim().toLowerCase();
  const message = String(body.message || "").trim();
  if (!validEmail(email)) throw fail("Informe um e-mail válido.", 400);
  if (message.length < 8) throw fail("Escreva o pedido com um pouco mais de detalhe.", 400);
  if (message.length > 2000) throw fail("O pedido está longo demais.", 400);

  const key = secret(env, "RESEND_API_KEY");
  if (!key) throw fail("Envio de e-mail não configurado.", 503);
  const to = secret(env, "PRIVACY_INBOX") || PANEL_EMAIL;
  const from = secret(env, "AUTH_EMAIL_FROM") || FROM;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `privacy/${email}/${Date.now()}`,
    },
    body: JSON.stringify({
      from,
      to: [to],
      reply_to: email,
      subject: "ReadEdy — pedido de privacidade",
      text: `Pedido de ${email}\n\n${message}`,
      html: `<p>Pedido de <strong>${escapeHtml(email)}</strong></p><p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>`,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("[privacy email]", response.status, detail.slice(0, 300));
    throw fail("Não foi possível enviar o pedido.", 502);
  }
  return json({ ok: true });
}
