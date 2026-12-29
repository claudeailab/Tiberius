// Writes down what somebody says while they say it: the microphone's sound goes straight to ElevenLabs or OpenAI, and the words
// come back at once (a WebSocket; the address is made by /api/voice/write). When it fails, the recording is still there (ear.ts)
import type { Writing } from "@/lib/integrations/speech";

const LAST = { elevenlabs: 1500, "openai-voice": 2500 };   // ms until the last words are there, once somebody has finished
const FRESH = 5 * 60_000;                                   // ms an address is kept for the next time

// words: all so far. turn: they have finished, told by what they said
interface On { words: (text: string) => void; turn: () => void }
export interface Writer { hear: (part: Float32Array) => void; finish: () => Promise<string | null>; close: () => void }   // finish: null: it failed

// The sound as whole numbers at a lower rate. Each is made of all that falls into it, which also softens what that rate can't hold
export function pcm(sound: Float32Array, rate: number, to: number): Int16Array {
  const step = rate / to, out = new Int16Array(Math.floor(sound.length / step));
  for (let n = 0; n < out.length; n++) {
    let sum = 0, count = 0;
    for (let k = Math.floor(n * step); k < Math.max(Math.floor((n + 1) * step), Math.floor(n * step) + 1) && k < sound.length; k++) { sum += sound[k]; count++; }
    out[n] = Math.max(-1, Math.min(1, count ? sum / count : 0)) * 32767;
  }
  return out;
}
const base64 = (part: Int16Array) => btoa(Array.from(new Uint8Array(part.buffer), b => String.fromCharCode(b)).join(""));

// Addresses, one ahead: each is good for one time. turns: see On
export function addresses(turns: boolean, signal: AbortSignal) {
  const ask = () => ({ at: Date.now(), is: fetch("/api/voice/write", { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ turns }) }).then(r => r.ok ? r.json() as Promise<Writing> : null).catch(() => null) });
  let next: ReturnType<typeof ask> | null = ask();
  return {
    prepare: () => { next ??= ask(); },
    take: () => { const n = next && Date.now() - next.at < FRESH ? next : ask(); next = null; return n.is; },
  };
}

export function openWriter(address: Promise<Writing | null>, rate: number, on: On): Writer {
  let to: Writing | null = null, socket: WebSocket | null = null, open = false, failed = false, closed = false, finishing = false;
  let done = "", now = "", settle: () => void = () => {};     // written for good; still changing
  let kept: Float32Array[] = [];                              // from before it was open, and what doesn't make up a message yet
  const settled = new Promise<void>(r => { settle = r; });
  const text = () => `${done}${done && now ? " " : ""}${now}`.trim();
  const fail = (why: string) => { if (closed || failed) return; console.warn(`[voice] live words: ${why}`); failed = true; settle(); socket?.close(); };
  const send = (e: object) => socket?.send(JSON.stringify(e));
  const say = (part: Int16Array, last = false) => to!.by === "elevenlabs" ? send({ message_type: "input_audio_chunk", audio_base_64: base64(part), commit: last, sample_rate: to!.rate }) : send({ type: "input_audio_buffer.append", audio: base64(part) });
  const flush = (all = false) => {
    if (!open || !kept.length || (!all && kept.length < 2)) return;
    const sound = new Float32Array(kept.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of kept) { sound.set(p, at); at += p.length; }
    kept = [];
    const whole = pcm(sound, rate, to!.rate), piece = to!.rate;                        // a second at most in each
    for (let n = 0; n < whole.length; n += piece) say(whole.slice(n, n + piece));
  };
  const last = () => { flush(true); if (to!.by === "elevenlabs") say(new Int16Array(to!.rate / 10), true); else send({ type: "input_audio_buffer.commit" }); };
  const tell = () => { if (!closed && text()) on.words(text()); };

  type FromIt = { message_type?: string; type?: string; text?: string; delta?: string; transcript?: string; error?: string | { message?: string }; reason?: string };
  const take = (e: FromIt) => {
    const is = e.message_type ?? e.type ?? "";
    if (is === "session_started") { if (to!.names.length) send({ message_type: "update_keyterms", keyterms: to!.names }); }
    // A name it doesn't take: only the short ones then
    else if (is === "keyterms_update_rejected") { const short = to!.names.filter(n => n.length <= 20).slice(0, 50); if (short.length < to!.names.length) { to!.names = short; send({ message_type: "update_keyterms", keyterms: short }); } }
    else if (is === "partial_transcript") { now = (e.text ?? "").trim(); tell(); }
    else if (is === "committed_transcript") { done = `${done} ${(e.text ?? "").trim()}`.trim(); now = ""; tell(); if (finishing) settle(); else if (done) on.turn(); }
    else if (is === "conversation.item.input_audio_transcription.delta") { now += e.delta ?? ""; tell(); }
    else if (is === "conversation.item.input_audio_transcription.completed") { done = (e.transcript ?? "").trim(); now = ""; tell(); settle(); }
    else if (e.error && !/^warning|commit_throttled|^insufficient_audio/.test(is)) fail(`${is} ${typeof e.error === "string" ? e.error : e.error.message ?? ""}`);
  };

  address.then(a => {
    if (closed) return;
    if (!a) { fail("no address"); return; }
    to = { ...a };
    const s = socket = new WebSocket(a.url, a.protocols);
    s.onopen = () => { open = true; flush(); if (finishing) last(); };
    s.onmessage = m => { try { take(JSON.parse(String(m.data)) as FromIt); } catch { /* not for us */ } };
    s.onerror = () => fail("not reached");
    s.onclose = e => fail(`closed (${e.code} ${e.reason})`);
  }, () => fail("no address"));

  const close = () => { closed = true; kept = []; settle(); socket?.close(); };
  return {
    hear: part => { if (failed || closed || finishing) return; kept.push(part); flush(); },
    finish: async () => {
      if (failed) return null;
      if (open && done && !now && to!.by === "elevenlabs") { const t = text(); close(); return t; }   // all of it is written for good
      finishing = true;
      if (open) last();
      await Promise.race([settled, new Promise(r => setTimeout(r, LAST[to?.by ?? "openai-voice"]))]);
      const t = text(), lost = failed || !open;
      close();
      return lost && !t ? null : t;
    },
    close,
  };
}
