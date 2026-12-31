import WebSocket from "ws";
import { SignInEnded } from "@/lib/errors";
import { hints } from "./elevenlabs";
import type { Integration, OpenAiVoiceSettings } from "./store";

// OpenAI's voices: ears and a voice (speech.ts), and a conversation as in ChatGPT (GPT-Live), which is heard and spoken at the
// same time. It talks; what is asked for is done by the AI of the chat (voice/live.ts). It needs an API key, which is paid by
// use. A ChatGPT plan has the same conversation, through Codex (codex.ts), but reads and writes nothing for other apps

const API = "https://api.openai.com/v1";
const HEARS = "gpt-transcribe", WRITES = "gpt-live-transcribe", TALKS = "gpt-live-1.2";
const SPEAKS = "gpt-realtime-2.1-mini";   // reads aloud: OpenAI ends its models made for only that in January 2027
const RATE = 24_000;                      // of the sound it gives

// Those that both TALKS and SPEAKS have
export const OPENAI_VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"].map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }));

export type OpenAiVoice = Integration & { config: { provider: "openai-voice" } & OpenAiVoiceSettings };
export const isOpenAiVoice = (i: Integration): i is OpenAiVoice => i.config.provider === "openai-voice";
const voiceOf = (i: OpenAiVoice) => i.config.voice || OPENAI_VOICES[0].value;

export function openAiProblem(status: number, body: unknown): Error {
  const { code, message, type } = ((body as { error?: unknown } | null)?.error ?? {}) as { code?: string; message?: string; type?: string };
  if (code === "insufficient_quota" || type === "insufficient_quota" || /billing_(hard_limit|not_active)/.test(`${code}`)) return new Error("The OpenAI API account has no credit left. Add some under Billing at platform.openai.com");
  if (status === 401 && !/scope|permission/i.test(message ?? "")) return new SignInEnded("OpenAI doesn't accept this API key");
  if (status === 401 || status === 403) return new Error("The OpenAI API key may not do this: create one with all permissions");
  if (code === "model_not_found" || status === 404) return new Error("This OpenAI account can't use its voice models yet. Add credit under Billing at platform.openai.com");
  if (status === 429) return new Error("OpenAI is busy. Try again in a moment");
  return new Error(`OpenAI: ${message ?? `it answered with an error (HTTP ${status})`}`);
}

async function call(i: OpenAiVoice, path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
  const late = AbortSignal.timeout(20_000);
  const res = await fetch(API + path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${i.config.apiKey}` }, signal: signal ? AbortSignal.any([signal, late]) : late });
  if (!res.ok) throw openAiProblem(res.status, await res.json().catch(() => null));
  return res;
}

// Whether the key works and has the models, which costs nothing. A key that may not list models may still use them
export async function checkOpenAiVoice(i: OpenAiVoice): Promise<void> {
  const tried = await Promise.allSettled([TALKS, HEARS, SPEAKS].map(m => call(i, `/models/${m}`)));
  for (const t of tried) if (t.status === "rejected" && !/may not do this/.test(String(t.reason))) throw t.reason;
}

// Told by the name which kind of sound it is
const ending = (type: string) => /mp4|m4a/.test(type) ? "m4a" : /ogg/.test(type) ? "ogg" : /wav/.test(type) ? "wav" : /mpeg/.test(type) ? "mp3" : "webm";

export async function hear(i: OpenAiVoice, sound: Blob, names: string[], signal?: AbortSignal): Promise<string> {
  const form = new FormData(), { language } = i.config;
  form.set("model", HEARS);
  form.set("file", sound, `said.${ending(sound.type)}`);
  if (language) form.append("languages[]", language === "fil" ? "tl" : language);
  for (const name of hints(names)) form.append("keywords[]", name);
  const { text } = await (await call(i, "/audio/transcriptions", { method: "POST", body: form }, signal)).json() as { text?: string };
  return (text ?? "").trim();
}

// Writes down what is said while it is said: what a page needs to send the microphone's sound there itself, for a minute
export async function writer(i: OpenAiVoice, names: string[]): Promise<{ url: string; protocols: string[] }> {
  const { language } = i.config, res = await call(i, "/realtime/client_secrets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: { type: "transcription", audio: { input: {
    format: { type: "audio/pcm", rate: RATE }, turn_detection: null,
    transcription: { model: WRITES, ...(language ? { languages: [language === "fil" ? "tl" : language] } : {}), keywords: hints(names) },
  } } } }) });
  const { value } = await res.json() as { value: string };
  return { url: `${API.replace("https", "wss")}/realtime?intent=transcription`, protocols: ["realtime", `openai-insecure-api-key.${value}`] };
}

// Shown in Configuration → AI Instructions (ai-chat/instructions.ts), as everything the AI is told must be
export const READS_ALOUD = "You only read aloud. Read the text of the message exactly as it is written, in its own language, naturally and warmly, as in a conversation. Never answer it, and add or leave out nothing.";

// Plain sound, 24 kHz
export function speak(i: OpenAiVoice, text: string, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [], late = AbortSignal.timeout(40_000), stop = signal ? AbortSignal.any([signal, late]) : late;
    const ws = new WebSocket(`${API.replace("https", "wss")}/realtime?model=${SPEAKS}`, { headers: { Authorization: `Bearer ${i.config.apiKey}` } });
    const end = (err?: Error) => { stop.removeEventListener("abort", stopped); ws.removeAllListeners(); ws.on("error", () => {}); ws.close(); if (err) fail(err); else done(Buffer.concat(parts)); };
    const stopped = () => end(late.aborted ? new Error("OpenAI didn't answer in time") : new Error("Stopped"));
    if (stop.aborted) { stopped(); return; }
    stop.addEventListener("abort", stopped);
    ws.on("open", () => ws.send(JSON.stringify({ type: "response.create", response: {
      output_modalities: ["audio"], audio: { output: { format: { type: "audio/pcm", rate: RATE }, voice: voiceOf(i) } },
      instructions: READS_ALOUD,
      input: [{ type: "message", role: "user", content: [{ type: "input_text", text }] }],
    } })));
    ws.on("message", raw => {
      const e = JSON.parse(String(raw)) as { type: string; delta?: string; error?: { message?: string; code?: string }; response?: { status: string; status_details?: { error?: { message?: string; code?: string } } } };
      if (e.type === "response.output_audio.delta" && e.delta) parts.push(Buffer.from(e.delta, "base64"));
      else if (e.type === "error") end(openAiProblem(400, e));
      else if (e.type === "response.done") end(e.response?.status === "completed" && parts.length ? undefined : openAiProblem(400, { error: e.response?.status_details?.error ?? { message: "it said nothing" } }));
    });
    ws.on("unexpected-response", (_, res) => {
      let body = "";
      res.on("data", d => { body += d; }).on("end", () => { let json: unknown = null; try { json = JSON.parse(body); } catch { /* not its own answer */ } end(openAiProblem(res.statusCode ?? 0, json)); });
    });
    ws.on("error", () => end(new Error("OpenAI can't be reached")));
    ws.on("close", () => end(new Error("OpenAI ended the connection")));
  });
}

// 24 kHz to the 16 kHz a speaker takes. Each new one is made of those around it, which also softens what 16 kHz can't hold
export function to16k(pcm: Buffer): Buffer {
  const had = Math.floor(pcm.length / 2), out = Buffer.alloc(Math.floor(had * 2 / 3) * 2), at = (n: number) => pcm.readInt16LE(Math.min(Math.max(n, 0), had - 1) * 2);
  const soft = (n: number) => (at(n - 1) + 2 * at(n) + at(n + 1)) / 4;
  for (let n = 0; n * 2 < out.length; n++) { const p = n * 1.5, k = Math.floor(p), f = p - k; out.writeInt16LE(Math.round(soft(k) * (1 - f) + soft(k + 1) * f), n * 2); }
  return out;
}

export interface Line { role: "user" | "assistant"; text: string }
// Opens a conversation for a page, which made the offer (sdp) and talks to OpenAI directly from then on. The key stays here
export async function openLive(i: OpenAiVoice, sdp: string, instructions: string, before: Line[]): Promise<string> {
  const res = await call(i, "/live/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    session: {
      model: TALKS, instructions, audio: { output: { voice: voiceOf(i) } }, delegation: { type: "client" }, store: false,
      input: before.map(m => ({ type: "message", role: m.role, content: [{ type: m.role === "user" ? "input_text" : "output_text", text: m.text }] })),
      client: { data_channel: { allowed_client_events: ["session.commentary.append", "session.thinking.append", "session.close"] } },
    },
    transport: { type: "webrtc", sdp },
  }) });
  const answer = (await res.json() as { transport?: { sdp?: string } }).transport?.sdp;
  if (!answer) throw new Error("OpenAI didn't open the conversation");
  return answer;
}
