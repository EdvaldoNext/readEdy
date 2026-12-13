/**
 * ReadEra TTS Proxy — Supabase Edge Function (Deno)
 *
 * Cadeia em modo auto:
 *   Com pack (tarja): Edge primeiro (tempos de palavra), depois a cadeia estável.
 *   Sem pack: estáveis primeiro, Microsoft por último.
 *   1. OpenAI tts-1 — OPENAI_API_KEY
 *   2. Google Cloud TTS — GOOGLE_CLOUD_TTS_API_KEY
 *   3. Google Translate (gratuito, sem token Microsoft)
 *   4. StreamElements (gratuito)
 *   5. edge-tts-universal (Microsoft Edge)
 *   6. WebSocket Edge manual (backup se o pacote npm falhar)
 *
 * GET ?text=&voice=&rate=&access_token=  →  audio/mpeg 200
 * GET/POST com pack=1  →  RDM1 + tempos das palavras + MP3
 * POST { text, voice, rate }  →  audio/mpeg 200
 */

import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const DEFAULT_VOICE = "pt-BR-FranciscaNeural";
const MAX_CHARS = 4000;

/* edge-tts / rany2 constants (atualizado pela comunidade) */
const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
const CHROMIUM_MAJOR = CHROMIUM_FULL_VERSION.split(".")[0];
const SEC_MS_GEC_VERSION = `1-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH = 11644473600;
const WSS_BASE =
  `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`;

let clockSkewSeconds = 0;

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;

function extractJwt(req: Request, url?: URL): string | null {
  const auth = req.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token && token.includes(".")) return token;
  }
  if (url) {
    const q = url.searchParams.get("access_token") || url.searchParams.get("authorization");
    if (q) return q;
  }
  return null;
}

async function authorizeTts(req: Request, url: URL) {
  const jwt = extractJwt(req, url);
  if (!jwt) {
    return { ok: false as const, status: 401, error: "Login required for cloud TTS" };
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) {
    return { ok: false as const, status: 401, error: "Invalid session" };
  }

  const userId = userData.user.id;
  const now = Date.now();
  const bucket = rateLimitMap.get(userId);
  if (!bucket || bucket.resetAt <= now) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    bucket.count += 1;
    if (bucket.count > RATE_LIMIT_MAX) {
      return { ok: false as const, status: 429, error: "TTS rate limit exceeded" };
    }
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: active, error: subErr } = await admin.rpc("is_subscription_active", {
    p_user_id: userId,
  });
  if (subErr) {
    console.error("[tts-proxy] subscription check", subErr);
    return { ok: false as const, status: 503, error: "Subscription check failed" };
  }
  if (!active) {
    return { ok: false as const, status: 402, error: "Subscription inactive" };
  }

  return { ok: true as const, userId, admin };
}

function logTtsUsage(
  admin: ReturnType<typeof createClient>,
  userId: string,
  voice: string,
  chars: number,
) {
  admin.from("usage_logs").insert({
    user_id: userId,
    event_type: "tts_request",
    metadata: { voice, chars },
  }).then(() => {}, (err: unknown) => console.warn("[tts-proxy] usage_logs", err));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS });
  }

  let text = "";
  let voice = DEFAULT_VOICE;
  let rate = 1.0;
  let pack = false;
  let requestUrl: URL | null = null;

  try {
    if (req.method === "GET") {
      requestUrl = new URL(req.url);
      text = (requestUrl.searchParams.get("text") || "").trim();
      voice = requestUrl.searchParams.get("voice") || DEFAULT_VOICE;
      rate = clampRate(Number(requestUrl.searchParams.get("rate") || "1.0"));
      pack = requestUrl.searchParams.get("pack") === "1";
    } else if (req.method === "POST") {
      requestUrl = new URL(req.url);
      const body = await req.json();
      text = String(body.text ?? "").trim();
      voice = String(body.voice ?? DEFAULT_VOICE);
      rate = clampRate(Number(body.rate) || 1.0);
      pack = body.pack === true;
    } else {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: CORS,
      });
    }

    const auth = await authorizeTts(req, requestUrl!);
    if (!auth.ok) {
      return jsonError(auth.error, auth.status);
    }

    if (!text) {
      return jsonError("text is required", 400);
    }

    const sendText = text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
    logTtsUsage(auth.admin, auth.userId, voice, sendText.length);
    const synth = await synthesizeWithFallback(sendText, voice, rate, pack);
    const body = pack ? packTtsBody(synth.audio, synth.words, synth.anchors, synth.dur) : synth.audio;

    return new Response(body, {
      status: 200,
      headers: {
        ...CORS,
        "Content-Type": pack ? "application/octet-stream" : "audio/mpeg",
        "Content-Length": String(body.byteLength),
        "Cache-Control": "no-store",
        "X-TTS-Engine": "readera-proxy",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[tts-proxy]", msg);
    return jsonError(msg, 500);
  }
});

function jsonError(msg: string, status: number): Response {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1.0;
  return Math.max(0.25, Math.min(3.0, rate));
}

function rateToProsody(rate: number): string {
  const pct = Math.round((rate - 1) * 100);
  return (pct >= 0 ? "+" : "") + pct + "%";
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/* ── Tempos de palavra (Edge) e pacote RDM1 ───────────────── */

type WordMark = { t: number; start: number };
type SynthResult = { audio: Uint8Array; words: WordMark[]; anchors?: WordMark[]; dur?: number };

function asAudio(audio: Uint8Array): SynthResult {
  return { audio, words: [] };
}

const MP3_KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MP3_HZ = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]];

/* Duração de um MP3 pela soma dos quadros (Layer III). Outro formato devolve 0. */
function mp3DurationSec(bytes: Uint8Array): number {
  const n = bytes.length;
  let i = 0;
  if (n > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    i = 10 + (((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f));
  }
  let sec = 0;
  while (i + 4 <= n) {
    const version = (bytes[i + 1] >> 3) & 3;
    const kbpsIndex = bytes[i + 2] >> 4;
    const hzIndex = (bytes[i + 2] >> 2) & 3;
    const isFrame = bytes[i] === 0xff && (bytes[i + 1] & 0xe6) === 0xe2 && version !== 1 &&
      kbpsIndex > 0 && kbpsIndex < 15 && hzIndex < 3;
    if (!isFrame) {
      i += 1;
      continue;
    }
    const hz = MP3_HZ[version]![hzIndex];
    const kbps = (version === 3 ? MP3_KBPS_V1 : MP3_KBPS_V2)[kbpsIndex];
    const samples = version === 3 ? 1152 : 576;
    sec += samples / hz;
    i += Math.floor((samples / 8) * kbps * 1000 / hz) + ((bytes[i + 2] >> 1) & 1);
  }
  return sec;
}

/* Em que letra e em que segundo cada trecho começa. Com isso a tarja do app
   se realinha a cada trecho, em vez de repartir a página inteira no chute. */
function chunkAnchors(
  source: string,
  chunks: string[],
  audioChunks: Uint8Array[],
): { anchors: WordMark[]; dur: number } {
  const none = { anchors: [], dur: 0 };
  if (chunks.length < 2) return none;
  const anchors: WordMark[] = [];
  let pos = 0;
  let sec = 0;
  for (let i = 0; i < chunks.length; i++) {
    const start = source.indexOf(chunks[i], pos);
    const dur = mp3DurationSec(audioChunks[i]);
    if (start < 0 || !(dur > 0)) return none;
    anchors.push({ t: Math.round(sec * 1000) / 1000, start });
    pos = start + chunks[i].length;
    sec += dur;
  }
  return { anchors, dur: Math.round(sec * 1000) / 1000 };
}

function ticksToSec(offset: number): number {
  if (!Number.isFinite(offset) || offset <= 0) return 0;
  return offset > 1000 ? offset / 10000000 : offset;
}

function alignWords(source: string, raw: Array<{ t: number; text: string }>): WordMark[] {
  const out: WordMark[] = [];
  let pos = 0;
  const lower = source.toLowerCase();
  for (let i = 0; i < raw.length; i++) {
    const token = String(raw[i].text || "").replace(/\s+/g, " ").trim();
    if (!token || !Number.isFinite(raw[i].t)) continue;
    let idx = source.indexOf(token, pos);
    if (idx < 0) idx = lower.indexOf(token.toLowerCase(), pos);
    if (idx < 0) continue;
    out.push({ t: Math.round(raw[i].t * 1000) / 1000, start: idx });
    pos = idx + token.length;
  }
  return out;
}

function packTtsBody(
  audio: Uint8Array,
  words: WordMark[],
  anchors?: WordMark[],
  dur?: number,
): Uint8Array {
  const meta: { words: WordMark[]; anchors?: WordMark[]; dur?: number } = { words };
  if (anchors && anchors.length && dur && dur > 0) {
    meta.anchors = anchors;
    meta.dur = dur;
  }
  const payload = new TextEncoder().encode(JSON.stringify(meta));
  const out = new Uint8Array(8 + payload.length + audio.length);
  out[0] = 0x52;
  out[1] = 0x44;
  out[2] = 0x4d;
  out[3] = 0x31;
  new DataView(out.buffer).setUint32(4, payload.length, false);
  out.set(payload, 8);
  out.set(audio, 8 + payload.length);
  return out;
}

function collectEdgeMetadata(message: string, raw: Array<{ t: number; text: string }>) {
  if (message.indexOf("Path:audio.metadata") < 0) return;
  const sep = message.indexOf("\r\n\r\n");
  if (sep < 0) return;
  let meta: { Metadata?: Array<{ Type?: string; Data?: { Offset?: number; text?: { Text?: string } } }> };
  try {
    meta = JSON.parse(message.slice(sep + 4));
  } catch {
    return;
  }
  const list = meta.Metadata || [];
  for (const item of list) {
    if (!item || item.Type !== "WordBoundary" || !item.Data) continue;
    const word = item.Data.text && item.Data.text.Text;
    if (!word) continue;
    raw.push({ t: ticksToSec(Number(item.Data.Offset)), text: word });
  }
}

/* ── Cadeia de providers ───────────────────────────────────── */

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + " timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function synthesizeWithFallback(
  text: string,
  voice: string,
  rate: number,
  pack?: boolean,
): Promise<SynthResult> {
  const mode = (Deno.env.get("TTS_PROVIDER") || "auto").toLowerCase();
  const errors: string[] = [];

  const providers: Array<{ name: string; run: () => Promise<SynthResult> }> = [];
  const edgeNpmQuick = () => withTimeout(synthesizeEdgeNpm(text, voice, rate), 8000, "edge-npm");
  const edgeWsQuick = () => synthesizeEdgeWebSocket(text, voice, rate, { timeoutMs: 6000, retries: 0 });
  const edgeNpmSlow = () => synthesizeEdgeNpm(text, voice, rate);
  const edgeWsSlow = () => synthesizeEdgeWebSocket(text, voice, rate);

  if (mode === "openai") {
    providers.push({ name: "openai", run: () => synthesizeOpenAI(text, voice, rate).then(asAudio) });
  } else if (mode === "google") {
    providers.push({ name: "google-cloud", run: () => synthesizeGoogleCloud(text, voice, rate).then(asAudio) });
  } else if (mode === "edge") {
    providers.push({ name: "edge-npm", run: edgeNpmSlow });
    providers.push({ name: "edge-ws", run: edgeWsSlow });
  } else if (mode === "translate") {
    providers.push({ name: "google-translate", run: () => synthesizeGoogleTranslate(text, voice) });
  } else {
    /* Com tarja (pack), Edge primeiro: só ele informa o tempo de cada palavra.
       Sem tarja, a cadeia estável continua igual, para a voz não mudar. */
    if (pack) {
      providers.push({ name: "edge-npm", run: edgeNpmQuick });
      providers.push({ name: "edge-ws", run: edgeWsQuick });
    }
    if (Deno.env.get("OPENAI_API_KEY")) {
      providers.push({ name: "openai", run: () => synthesizeOpenAI(text, voice, rate).then(asAudio) });
    }
    if (Deno.env.get("GOOGLE_CLOUD_TTS_API_KEY")) {
      providers.push({ name: "google-cloud", run: () => synthesizeGoogleCloud(text, voice, rate).then(asAudio) });
    }
    providers.push({ name: "google-translate", run: () => synthesizeGoogleTranslate(text, voice) });
    providers.push({ name: "streamelements", run: () => synthesizeStreamElements(text, voice) });
    if (!pack) {
      providers.push({ name: "edge-npm", run: edgeNpmSlow });
      providers.push({ name: "edge-ws", run: edgeWsSlow });
    }
  }

  for (const p of providers) {
    try {
      const data = await p.run();
      if (data && data.audio && data.audio.length > 100) {
        console.log(`[tts-proxy] OK ${p.name} (${data.audio.length} bytes, ${data.words.length} palavras)`);
        return data;
      }
      errors.push(`${p.name}: empty`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${p.name}: ${msg}`);
      console.warn(`[tts-proxy] ${p.name}:`, msg);
    }
  }

  throw new Error("Todos os motores TTS falharam: " + errors.join(" | "));
}

/* ── OpenAI tts-1 ──────────────────────────────────────────── */

function mapOpenAIVoice(voice: string): string {
  const v = voice.toLowerCase();
  if (v.includes("male") || v.includes("antonio") || v.includes("donaldo")) return "onyx";
  return "nova";
}

async function synthesizeOpenAI(
  text: string,
  voice: string,
  rate: number,
): Promise<Uint8Array> {
  const key = Deno.env.get("OPENAI_API_KEY");
  if (!key) throw new Error("OPENAI_API_KEY not set");

  const resp = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: Deno.env.get("OPENAI_TTS_MODEL") || "tts-1",
      input: text,
      voice: mapOpenAIVoice(voice),
      speed: rate,
      response_format: "mp3",
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => "");
    throw new Error(`OpenAI ${resp.status}: ${errBody.slice(0, 180)}`);
  }
  return new Uint8Array(await resp.arrayBuffer());
}

/* ── Google Cloud TTS ──────────────────────────────────────── */

function mapGoogleCloudVoice(voice: string): { languageCode: string; name: string } {
  const v = voice.toLowerCase();
  if (v.startsWith("pt-br")) return { languageCode: "pt-BR", name: "pt-BR-Neural2-C" };
  if (v.startsWith("pt")) return { languageCode: "pt-PT", name: "pt-PT-Neural2-A" };
  if (v.startsWith("en")) return { languageCode: "en-US", name: "en-US-Neural2-C" };
  if (v.startsWith("es")) return { languageCode: "es-ES", name: "es-ES-Neural2-A" };
  return { languageCode: "pt-BR", name: "pt-BR-Neural2-C" };
}

async function synthesizeGoogleCloud(
  text: string,
  voice: string,
  rate: number,
): Promise<Uint8Array> {
  const key = Deno.env.get("GOOGLE_CLOUD_TTS_API_KEY");
  if (!key) throw new Error("GOOGLE_CLOUD_TTS_API_KEY not set");

  const mapped = mapGoogleCloudVoice(voice);
  const resp = await fetch(
    `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: mapped.languageCode, name: mapped.name },
        audioConfig: { audioEncoding: "MP3", speakingRate: rate },
      }),
    },
  );

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => "");
    throw new Error(`Google Cloud ${resp.status}: ${errBody.slice(0, 180)}`);
  }

  const json = await resp.json();
  if (!json.audioContent) throw new Error("Google Cloud: sem audioContent");

  const binary = atob(json.audioContent);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/* ── Google Translate (gratuito) ───────────────────────────── */

function voiceToGoogleLang(voice: string): string {
  const v = voice.toLowerCase();
  if (v.startsWith("pt-br")) return "pt-br";
  if (v.startsWith("pt")) return "pt";
  if (v.startsWith("en")) return "en";
  if (v.startsWith("es")) return "es";
  if (v.startsWith("fr")) return "fr";
  if (v.startsWith("de")) return "de";
  if (v.startsWith("it")) return "it";
  return "pt-br";
}

function splitTextIntoChunks(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text.trim();
  while (remaining.length > 0) {
    if (remaining.length <= maxLen) {
      chunks.push(remaining);
      break;
    }
    const slice = remaining.substring(0, maxLen);
    let cutAt = Math.max(
      slice.lastIndexOf(". "),
      slice.lastIndexOf("! "),
      slice.lastIndexOf("? "),
    );
    if (cutAt <= 0) cutAt = Math.max(slice.lastIndexOf(", "), slice.lastIndexOf(" "));
    if (cutAt <= 0) cutAt = maxLen;
    else cutAt += 1;
    chunks.push(remaining.substring(0, cutAt).trim());
    remaining = remaining.substring(cutAt).trim();
  }
  return chunks.filter((c) => c.length > 0);
}

async function synthesizeGoogleTranslate(
  text: string,
  voice: string,
): Promise<SynthResult> {
  const lang = voiceToGoogleLang(voice);
  const chunks = splitTextIntoChunks(text, 180);
  const audioChunks: Uint8Array[] = [];
  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    `(KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`;

  const clients = ["tw-ob", "gtx", "dict-chrome-ex", "webapp"];

  for (const chunk of chunks) {
    let got = false;
    for (const client of clients) {
      const url =
        `https://translate.google.com/translate_tts?ie=UTF-8&client=${client}` +
        `&tl=${lang}&q=${encodeURIComponent(chunk)}`;
      try {
        const resp = await fetch(url, {
          headers: {
            "User-Agent": ua,
            Referer: "https://translate.google.com/",
            Accept: "audio/mpeg, audio/*",
          },
        });
        if (resp.ok) {
          const buf = await resp.arrayBuffer();
          if (buf.byteLength > 80) {
            audioChunks.push(new Uint8Array(buf));
            got = true;
            break;
          }
        }
      } catch (_) {
        /* próximo client */
      }
    }
    if (!got) throw new Error(`Google Translate falhou (${chunk.length} chars)`);
  }
  return { audio: concatChunks(audioChunks), words: [], ...chunkAnchors(text, chunks, audioChunks) };
}

/* ── StreamElements (gratuito, pt-BR) ──────────────────────── */

function mapStreamElementsVoice(voice: string): string {
  const v = voice.toLowerCase();
  if (v.includes("antonio") || v.includes("male") || v.includes("donaldo")) return "Ricardo";
  return "Vitoria";
}

async function synthesizeStreamElements(
  text: string,
  voice: string,
): Promise<SynthResult> {
  const seVoice = mapStreamElementsVoice(voice);
  const chunks = splitTextIntoChunks(text, 250);
  const audioChunks: Uint8Array[] = [];

  for (const chunk of chunks) {
    const url =
      `https://api.streamelements.com/kappa/v2/speech?voice=${encodeURIComponent(seVoice)}` +
      `&text=${encodeURIComponent(chunk)}`;
    const resp = await fetch(url, {
      headers: { Accept: "audio/mpeg, audio/*" },
    });
    if (!resp.ok) throw new Error(`StreamElements ${resp.status}`);
    const buf = await resp.arrayBuffer();
    if (buf.byteLength < 80) throw new Error("StreamElements: áudio vazio");
    audioChunks.push(new Uint8Array(buf));
  }
  return { audio: concatChunks(audioChunks), words: [], ...chunkAnchors(text, chunks, audioChunks) };
}

/* ── edge-tts-universal (npm, dinâmico) ────────────────────── */

async function synthesizeEdgeNpm(
  text: string,
  voice: string,
  rate: number,
): Promise<SynthResult> {
  const { EdgeTTS } = await import("npm:edge-tts-universal@1.4.0");
  const tts = new EdgeTTS(text, voice, { rate: rateToProsody(rate) });
  const result = await tts.synthesize();
  const buf = await result.audio.arrayBuffer();
  if (!buf || buf.byteLength < 80) throw new Error("edge-tts-universal: vazio");
  const subtitle = (result.subtitle || []) as Array<{ offset?: number; text?: string }>;
  const raw = subtitle.map((word) => ({
    t: ticksToSec(Number(word.offset)),
    text: word.text || "",
  }));
  return { audio: new Uint8Array(buf), words: alignWords(text, raw) };
}

/* ── Edge WebSocket manual (protocolo edge-tts) ────────────── */

async function generateSecMsGecHash(): Promise<string> {
  const unixSec = Math.floor(Date.now() / 1000) + clockSkewSeconds;
  let ticks = unixSec + WIN_EPOCH;
  ticks -= ticks % 300;
  const input = `${Math.floor(ticks * 1e7)}${TRUSTED_CLIENT_TOKEN}`;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function edgeDateString(): string {
  const d = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${d.getUTCDate()} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

function toMicrosoftVoice(voice: string): string {
  const m = voice.match(/^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/);
  if (!m) return voice;
  let region = m[2];
  let name = m[3];
  if (name.includes("-")) {
    region = `${region}-${name.slice(0, name.indexOf("-"))}`;
    name = name.slice(name.indexOf("-") + 1);
  }
  return `Microsoft Server Speech Text to Speech Voice (${m[1]}-${region}, ${name})`;
}

function cleanEdgeText(s: string): string {
  return Array.from(s).map((ch) => {
    const c = ch.charCodeAt(0);
    if ((c >= 0 && c <= 8) || (c >= 11 && c <= 12) || (c >= 14 && c <= 31)) return " ";
    return ch;
  }).join("");
}

async function synthesizeEdgeWebSocket(
  text: string,
  voiceKey: string,
  rate: number,
  opts?: { timeoutMs?: number; retries?: number },
): Promise<SynthResult> {
  const timeoutMs = opts && opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : 22_000;
  const retries = opts && opts.retries === 0 ? 0 : 1;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await synthesizeEdgeWebSocketOnce(text, voiceKey, rate, timeoutMs);
    } catch (e) {
      if (attempt < retries) {
        clockSkewSeconds += 30;
        continue;
      }
      throw e;
    }
  }
  throw new Error("Edge WS failed");
}

async function synthesizeEdgeWebSocketOnce(
  text: string,
  voiceKey: string,
  rate: number,
  timeoutMs = 22_000,
): Promise<SynthResult> {
  const msVoice = toMicrosoftVoice(voiceKey);
  const pct = Math.round((rate - 1) * 100);
  const rateStr = (pct >= 0 ? "+" : "") + pct + "%";
  const escaped = cleanEdgeText(text)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const lang = voiceKey.substring(0, 5);
  const ssml =
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'>` +
    `<voice name='${msVoice}'><prosody rate='${rateStr}'>${escaped}</prosody></voice></speak>`;

  const secMsGec = await generateSecMsGecHash();
  const connId = crypto.randomUUID().replace(/-/g, "");
  const wsUrl =
    `${WSS_BASE}&ConnectionId=${connId}&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

  const reqId = crypto.randomUUID().replace(/-/g, "");
  const ts = edgeDateString();
  const speechConfig =
    `X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
  `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"true"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`;
  const ssmlMsg =
    `X-RequestId:${reqId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml}`;

  return new Promise<SynthResult>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    const chunks: Uint8Array[] = [];
    const rawWords: Array<{ t: number; text: string }> = [];
    let settled = false;
    let audioReceived = false;

    const done = (ok: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch (_) { /* ignore */ }
      if (ok && chunks.length > 0) {
        resolve({ audio: concatChunks(chunks), words: alignWords(text, rawWords) });
      } else reject(new Error(reason ?? "Edge WS sem áudio"));
    };

    const timer = setTimeout(() => done(false, "Edge WS timeout"), timeoutMs);

    ws.onopen = () => {
      ws.send(speechConfig);
      ws.send(ssmlMsg);
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        collectEdgeMetadata(ev.data, rawWords);
        if (ev.data.includes("Path:turn.end")) {
          if (audioReceived) done(true);
          else done(false, "turn.end sem áudio");
        }
        if (/statuscode=40[13]/.test(ev.data)) done(false, "Edge 403");
      } else {
        const buf = ev.data as ArrayBuffer;
        if (buf.byteLength < 2) return;
        const headerLen = new DataView(buf).getUint16(0, false);
        const start = 2 + headerLen;
        if (buf.byteLength > start) {
          chunks.push(new Uint8Array(buf.slice(start)));
          audioReceived = true;
        }
      }
    };

    ws.onerror = () => done(false, "Edge WS error");
    ws.onclose = () => {
      if (!settled && audioReceived) done(true);
      else if (!settled) done(false, "Edge WS closed");
    };
  });
}
