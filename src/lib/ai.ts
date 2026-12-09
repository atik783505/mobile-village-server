// AI provider routing: Groq (primary) -> Gemini (fallback).
// Keys come from server env only (GROQ_API_KEY / GEMINI_API_KEY) and are
// never logged, returned to clients, or stored anywhere else. When both
// providers fail (free-tier limit, outage, no key) callers fall back to
// rule-based answers built from real database rows.

export type AiProvider = 'groq' | 'gemini' | 'rule-based';

export interface AiResult {
  text: string;
  provider: Exclude<AiProvider, 'rule-based'>;
}

const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const TIMEOUT_MS = 20_000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq(system: string, user: string): Promise<string> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('groq not configured');
  const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: GROQ_MODEL,
      temperature: 0.3,
      max_tokens: 500,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`groq ${res.status}`);
  const data: any = await res.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('groq empty');
  return text;
}

async function callGemini(system: string, user: string): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('gemini not configured');
  const res = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 500 },
      }),
    },
  );
  if (!res.ok) throw new Error(`gemini ${res.status}`);
  const data: any = await res.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((p: any) => p?.text ?? '')
    .join('')
    .trim();
  if (!text) throw new Error('gemini empty');
  return text;
}

/** Groq first; on any failure (incl. 429 free-limit) Gemini; else throw. */
export async function aiComplete(system: string, user: string): Promise<AiResult> {
  try {
    return { text: await callGroq(system, user), provider: 'groq' };
  } catch (groqError: any) {
    console.warn('[ai] groq failed, trying gemini:', groqError?.message ?? 'error');
  }
  return { text: await callGemini(system, user), provider: 'gemini' };
}

export function aiConfigured(): { groq: boolean; gemini: boolean } {
  return {
    groq: Boolean(process.env.GROQ_API_KEY),
    gemini: Boolean(process.env.GEMINI_API_KEY),
  };
}
