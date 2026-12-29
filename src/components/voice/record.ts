// Sounds in the browser: what the microphone needs, and what comes back

// iPhone: recording and playing are two kinds of sound to it; as "playback" an answer is also heard with the ringer off
export const soundFor = (type: "play-and-record" | "playback" | "auto") => { const s = (navigator as { audioSession?: { type: string } }).audioSession; if (s) try { s.type = type; } catch { /* not this one */ } };

// Why the microphone can't be used, in words
export function micProblem(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") return "Tiberius may not use the microphone. Allow it in the browser's settings for this site";
  if (name === "NotFoundError") return "No microphone was found";
  if (name === "NotReadableError") return "Another app is using the microphone";
  return "The microphone didn't start";
}

// ---- What is heard back ----

const NOTES = { done: [[660, 0], [990, 0.11]], ask: [[784, 0]], failed: [[330, 0], [247, 0.14]] } as const;
// listens: the microphone is open too
export function chime(context: AudioContext, kind: keyof typeof NOTES, listens = false) {
  if (!listens) soundFor("playback");
  context.resume().catch(() => {});
  for (const [pitch, after] of NOTES[kind]) {
    const t = context.currentTime + 0.02 + after, tone = context.createOscillator(), volume = context.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0, t);
    volume.gain.linearRampToValueAtTime(0.18, t + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    tone.connect(volume).connect(context.destination);
    tone.start(t);
    tone.stop(t + 0.32);
  }
}

// A recording as words; it says why when there are none
export async function writeDown(sound: Blob, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.set("sound", sound);
  const res = await fetch("/api/voice/dictate", { method: "POST", body: form, signal }).catch(() => null), json = await res?.json().catch(() => null) as { text?: string; error?: string } | null;
  if (!res?.ok || !json?.text) throw new Error(json?.error ?? "What you said couldn't be written down. Try again");
  return json.text;
}

// Answers with a way to stop it
export async function play(context: AudioContext, file: string): Promise<() => void> {
  soundFor("playback");
  await context.resume();
  const from = context.createBufferSource();
  from.buffer = await context.decodeAudioData(Uint8Array.from(atob(file), c => c.charCodeAt(0)).buffer);
  from.connect(context.destination);
  from.start();
  return () => { try { from.stop(); } catch { /* over */ } };
}

// A phone that locks its screen would end a conversation. Answers with what lets it lock again
export function keepAwake(): () => void {
  let over = false, lock: WakeLockSentinel | null = null;
  navigator.wakeLock?.request("screen").then(l => { if (over) void l.release(); else lock = l; }, () => {});
  return () => { over = true; void lock?.release().catch(() => {}); };
}

// The iPhone's other sounds (music in another app) may go on
export const soundOver = () => soundFor("auto");
