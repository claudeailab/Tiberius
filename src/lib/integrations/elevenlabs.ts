import { SignInEnded } from "@/lib/errors";
import { planName } from "./ai-program";
import type { ElevenLabsSettings, Integration } from "./store";
import type { SpeechUsage } from "./types";

// ElevenLabs: ears and a voice (speech.ts). It has no devices. What was said goes there as a
// recording and comes back as words; what the AI answers goes there as words and comes back as sound. Who thinks is an AI
// integration (Anthropic or OpenAI), never ElevenLabs. Needs only an API key: its free plan is enough for a home

const API = "https://api.elevenlabs.io";
const HEARS = "scribe_v3", WRITES = "scribe_v3_live", SPEAKS = "eleven_v4_turbo";   // turbo: speech starts sooner, and half the price

export type ElevenLabs = Integration & { config: { provider: "elevenlabs" } & ElevenLabsSettings };
export const isElevenLabs = (i: Integration): i is ElevenLabs => i.config.provider === "elevenlabs";

// What a key may be kept from doing: a new key may do nothing until it is allowed, so the message says what to turn on
const ALLOW = { hear: "Speech to Text", speak: "Text to Speech", voices: "Voices (Read)", usage: "User (Read)" };
class NotAllowed extends Error {}

export function problemOf(status: number, body: unknown, what: keyof typeof ALLOW): Error {
  const raw = (body as { detail?: unknown } | null)?.detail, detail = (typeof raw === "object" && raw && !Array.isArray(raw) ? raw : {}) as { status?: string; code?: string; message?: string };
  const said = `${detail.status} ${detail.code}`;
  if (/missing_permissions/.test(said)) return new NotAllowed(`The API key may not do this yet: in ElevenLabs, edit the key and allow ${ALLOW[what]}`);
  if (/detected_unusual_activity/.test(said)) return new Error("ElevenLabs refuses its free plan on this network, as it does with some VPNs and shared addresses. A paid plan works");
  if (/paid_plan_required/.test(said)) return new Error("This voice needs a paid ElevenLabs plan. Choose another one");
  if (/voice_not_found/.test(said)) return new Error("This voice isn't in the ElevenLabs account any more. Choose another one");
  if (/quota_exceeded|insufficient_credits/.test(said) || status === 402) return new Error("The ElevenLabs allowance is used up");
  if (/invalid_api_key/.test(said) || status === 401) return new SignInEnded("ElevenLabs doesn't accept this API key");
  if (status === 429) return new Error("ElevenLabs is busy. Try again in a moment");
  return new Error(`ElevenLabs: ${detail.message ?? `it answered with an error (HTTP ${status})`}`);
}

async function call(key: string, what: keyof typeof ALLOW, path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
  const late = AbortSignal.timeout(20_000);
  const res = await fetch(API + path, { ...init, headers: { ...init.headers, "xi-api-key": key }, signal: signal ? AbortSignal.any([signal, late]) : late });
  if (!res.ok) throw problemOf(res.status, await res.json().catch(() => null), what);
  return res;
}
const json = (body: object): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// ---- Hearing and speaking ----

// Names it should know (devices, areas, scenes), as it takes them: up to 5 words, and no more than 100, as with more every
// question is charged as 20 seconds
export function hints(names: string[]): string[] {
  const clean = names.map(n => n.replace(/[<>{}[\]\\]/g, " ").replace(/\s+/g, " ").trim());
  return [...new Set(clean.filter(n => n.length > 1 && n.length <= 50 && n.split(" ").length <= 5))].slice(0, 100);
}

export async function hear(i: ElevenLabs, sound: Blob, names: string[], signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.set("model_id", HEARS);
  form.set("file", sound, "said");
  if (i.config.language) form.set("language_code", i.config.language);
  form.set("tag_audio_events", "false");
  form.set("timestamps_granularity", "none");
  for (const name of hints(names)) form.append("keyterms", name);
  const { text } = await (await call(i.config.apiKey, "hear", "/v1/speech-to-text", { method: "POST", body: form }, signal)).json() as { text?: string };
  return (text ?? "").trim();
}

// Writes down what is said while it is said: a page sends the microphone's sound to this address and gets the words, without
// the key (the token works once, for 15 minutes). turns: it says when somebody has finished, by what they say, not only by a pause
export async function writer(i: ElevenLabs, turns: boolean): Promise<string> {
  const { token } = await (await call(i.config.apiKey, "hear", "/v1/single-use-token/realtime_scribe", { method: "POST" })).json() as { token: string };
  const q = new URLSearchParams({ model_id: WRITES, token, audio_format: "pcm_16000", no_verbatim: "true", commit_strategy: turns ? "turn_prediction" : "vad" });
  if (i.config.language) q.set("language_code", i.config.language);
  return `${API.replace("https", "wss")}/v1/speech-to-text/realtime?${q}`;
}

// An MP3; as: for a speaker that takes only plain sound. One without a chosen voice speaks with the first there is: whoever
// asks for sound has no screen to read from
export async function speak(i: ElevenLabs, text: string, signal?: AbortSignal, as = "mp3_44100_64"): Promise<Buffer> {
  const { language } = i.config, voice = i.config.voice || i.config.voices?.[0]?.value;
  if (!voice) throw new Error("The ElevenLabs account has no voice");
  const res = await call(i.config.apiKey, "speak", `/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=${as}`,
    json({ text, model_id: SPEAKS, ...(language ? { language_code: language } : {}) }), signal);
  return Buffer.from(await res.arrayBuffer());
}

// ---- The integration ----

interface Voice { value: string; label: string; sample?: string }
async function readVoices(key: string): Promise<Voice[]> {
  const { voices } = await (await call(key, "voices", "/v2/voices?page_size=100&sort=name&sort_direction=asc")).json() as { voices: { voice_id: string; name: string; preview_url?: string | null }[] };
  return voices.map(v => ({ value: v.voice_id, label: v.name, ...(v.preview_url?.startsWith("https://") ? { sample: v.preview_url } : {}) }));
}

// Whether the key may hear and speak, without using any of the allowance: questions that can't be answered (no sound, no such
// voice) are refused for the key first
async function mayBoth(key: string) {
  const form = new FormData();
  form.set("model_id", HEARS);
  const tried = await Promise.allSettled([call(key, "hear", "/v1/speech-to-text", { method: "POST", body: form }), call(key, "speak", "/v1/text-to-speech/none", json({ text: "-", model_id: SPEAKS }))]);
  for (const t of tried) if (t.status === "rejected" && (t.reason instanceof NotAllowed || t.reason instanceof SignInEnded)) throw t.reason;
}

// null: the key may not read it, which nothing depends on
const readUsage = (key: string): Promise<SpeechUsage | null> => call(key, "usage", "/v1/user/subscription").then(r => r.json()).then(
  (s: { character_count: number; character_limit: number; next_character_count_reset_unix?: number | null; tier?: string; status?: string; voice_slots_used?: number; voice_limit?: number }) =>
    ({ ...(s.tier ? { plan: planName(s.tier) } : {}), ...(s.status && !/^(active|free|trialing)$/.test(s.status) ? { problem: planName(s.status).toLowerCase() } : {}),
      ...(s.voice_limit ? { voices: { used: s.voice_slots_used ?? 0, of: s.voice_limit } } : {}), used: s.character_count, of: s.character_limit, ...(s.next_character_count_reset_unix ? { renews: new Date(s.next_character_count_reset_unix * 1000).toISOString() } : {}) }), () => null);

// What the account has, which is the integration's connection check
export async function checkElevenLabs({ config: { apiKey } }: ElevenLabs): Promise<{ voices: Voice[]; usage?: SpeechUsage }> {
  const [voices, usage] = await Promise.all([readVoices(apiKey), readUsage(apiKey), mayBoth(apiKey)]);
  return { voices, usage: usage ?? undefined };
}

// A voice's own sample, which costs nothing
export async function sampleOf(i: ElevenLabs, voice: string): Promise<Buffer | null> {
  const url = i.config.voices?.find(v => v.value === voice)?.sample;
  if (!url) return null;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}
