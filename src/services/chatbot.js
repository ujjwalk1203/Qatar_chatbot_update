import { buildChatContext, parseQuery } from "../domain/chat.js";

const REQUEST_TIMEOUT_MS = 20_000;

const VALID_INTENTS = new Set([
  "asset", "request", "requests", "manholes", "schedule",
  "workorders", "conflicts", "capacity", "summary", "help", "answer", "unknown",
]);

const SYSTEM_PROMPT = `You are the CRA Duct Management System (DMS) AI assistant.
Convert the user's question into a single JSON object (no markdown, no code fences) matching this schema:
{
  "intent": "asset" | "request" | "requests" | "manholes" | "schedule" | "workorders" | "conflicts" | "capacity" | "summary" | "help" | "answer",
  "assetIds": string[],      // e.g. ["DS-0012", "MH-1011"]
  "requestIds": string[],    // e.g. ["O-DR-2026-00001"]
  "statuses": string[] | null, // one or more of: SUBMITTED, UNDER_REVIEW, RESERVED, APPROVED, REJECTED, EXPIRED, IN_SERVICE, REVISION_REQUIRED, COMPLETION_NOTICE, COMPLETED
  "operator": "OOREDOO" | "VODAFONE" | "QNBN" | null,
  "zone": number | null,
  "type": "DUCT_RESERVATION" | "MANHOLE_ACCESS" | null,
  "reply": string | null     // required when intent is "answer"; concise helpful answer in the user's language (English or Arabic)
}

Rules:
- Use "asset", "request", "requests", "manholes", "schedule", "workorders", "conflicts", "capacity", "summary", or "help" whenever the user asks to find/filter/show DMS records or map assets so the app executes the query against live state and highlights them on the map.
- Use "answer" for general questions, greetings, explanations, or analytical questions answered from dmsContext. Always respect the user's visible data in dmsContext.
- If prevContext is provided and the user asks a follow-up ("only approved", "what about zone 63"), merge with prevContext.`;

export function detectProvider(integrations = {}) {
  if (integrations.chatbotEndpoint) return "endpoint";
  const key = integrations.chatbotApiKey?.trim();
  if (!key) return null;
  const explicit = integrations.chatbotProvider?.trim().toLowerCase();
  if (explicit === "gemini" || explicit === "openai") return explicit;
  if (key.startsWith("sk-")) return "openai";
  return "gemini";
}

export function normalizeIntent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const intent = typeof raw.intent === "string" && VALID_INTENTS.has(raw.intent) ? raw.intent : "unknown";
  const zoneNum = typeof raw.zone === "number" ? raw.zone : raw.zone ? Number(raw.zone) : NaN;
  const op = typeof raw.operator === "string" ? raw.operator.trim().toUpperCase() : null;
  const statuses = Array.isArray(raw.statuses)
    ? raw.statuses.filter((s) => typeof s === "string").map((s) => s.trim().toUpperCase())
    : null;
  return {
    intent,
    assetIds: Array.isArray(raw.assetIds) ? raw.assetIds.filter((x) => typeof x === "string").map((x) => x.trim().toUpperCase()) : [],
    requestIds: Array.isArray(raw.requestIds) ? raw.requestIds.filter((x) => typeof x === "string").map((x) => x.trim().toUpperCase()) : [],
    statuses: statuses?.length ? statuses : null,
    operator: op || null,
    zone: Number.isFinite(zoneNum) ? zoneNum : null,
    type: raw.type === "DUCT_RESERVATION" || raw.type === "MANHOLE_ACCESS" ? raw.type : null,
    reply: typeof raw.reply === "string" && raw.reply.trim() ? raw.reply.trim() : null,
  };
}

export function extractJson(text) {
  const trimmed = String(text || "").trim();
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("Invalid JSON response from AI");
  }
}

async function fetchWithTimeout(url, options, externalSignal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onAbort);
  }
}

async function callGemini({ apiKey, model, payload, signal }) {
  const m = model || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(payload) }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
    }),
  }, signal);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini API error (${res.status})`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Empty response from Gemini API");
  return normalizeIntent(extractJson(text));
}

async function callOpenAI({ apiKey, model, payload, signal }) {
  const res = await fetchWithTimeout("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: model || "gpt-4o-mini",
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(payload) },
      ],
    }),
  }, signal);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `OpenAI API error (${res.status})`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Empty response from OpenAI API");
  return normalizeIntent(extractJson(text));
}

async function callEndpoint({ endpoint, apiKey, payload, signal }) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetchWithTimeout(endpoint, { method: "POST", headers, body: JSON.stringify(payload) }, signal);
  if (!res.ok) throw new Error(`Chatbot endpoint error (${res.status})`);
  return normalizeIntent(await res.json());
}

/**
 * Interprets a user query using the configured AI provider (Gemini, OpenAI, or
 * custom endpoint), falling back to the local rule-based parser on failure.
 */
export async function interpretQuery({ text, prev, state, user, integrations, signal }) {
  const provider = detectProvider(integrations);
  if (!provider) return { parsed: parseQuery(text, prev), provider: "local", error: null };

  const payload = {
    text,
    prevContext: prev,
    dmsContext: buildChatContext(state, user),
  };

  try {
    let parsed = null;
    if (provider === "endpoint") {
      parsed = await callEndpoint({ endpoint: integrations.chatbotEndpoint, apiKey: integrations.chatbotApiKey, payload, signal });
    } else if (provider === "gemini") {
      parsed = await callGemini({ apiKey: integrations.chatbotApiKey, model: integrations.chatbotModel, payload, signal });
    } else if (provider === "openai") {
      parsed = await callOpenAI({ apiKey: integrations.chatbotApiKey, model: integrations.chatbotModel, payload, signal });
    }
    if (parsed) return { parsed, provider, error: null };
  } catch (err) {
    if (signal?.aborted) throw err;
    const msg = err?.name === "AbortError" ? "Request timed out" : err?.message || "AI request failed";
    return { parsed: parseQuery(text, prev), provider: "local", error: msg };
  }
  return { parsed: parseQuery(text, prev), provider: "local", error: null };
}
