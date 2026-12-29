// The microphone of a conversation that goes one after the other (ElevenLabs): open from its beginning to its end, also while
// the answer is read, so that the person can interrupt it. Only what somebody says is kept, never the silence before it
import { listener } from "@/lib/voice/listener";
import { micProblem, soundFor } from "./record";

const RATE = 16_000, STEP = 50, BEFORE = 12, LONGEST = 110_000 / STEP;   // Hz; ms of a part; parts kept from before somebody speaks; parts of one turn
const QUIET = 1300;                                                      // ms of silence that end what is said
// While the answer is read: louder and longer than what the speaker leaves in the microphone
const FIRM = { floor: 0.035, least: 6 };

export interface Turn { began: Promise<boolean>; sound: Promise<Blob | null>; speaks: () => boolean; send: () => void; drop: () => void }   // began: somebody speaks; false, null: nobody did
export interface Ear { listen: (o: { nothing: number; firm?: boolean }) => Turn; close: () => void }

function file(parts: Float32Array[], rate: number): Blob {
  const had = parts.reduce((n, p) => n + p.length, 0), all = new Float32Array(had), step = rate / RATE, out = new DataView(new ArrayBuffer(44 + Math.floor(had / step) * 2)), size = out.byteLength - 44;
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const text = (from: number, t: string) => { for (let n = 0; n < t.length; n++) out.setUint8(from + n, t.charCodeAt(n)); };
  text(0, "RIFF"); out.setUint32(4, 36 + size, true); text(8, "WAVEfmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, RATE, true); out.setUint32(28, RATE * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  text(36, "data"); out.setUint32(40, size, true);
  for (let n = 0; n < size / 2; n++) {
    let sum = 0, count = 0;                                              // all that falls into it, which also softens what 16 kHz can't hold
    for (let k = Math.floor(n * step); k < Math.max(Math.floor((n + 1) * step), Math.floor(n * step) + 1) && k < had; k++) { sum += all[k]; count++; }
    out.setInt16(44 + n * 2, Math.max(-1, Math.min(1, count ? sum / count : 0)) * 32767, true);
  }
  return new Blob([out.buffer], { type: "audio/wav" });
}

export async function openEar(context: AudioContext, onLevel: (level: number) => void): Promise<Ear> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("The microphone works only at Tiberius's HTTPS address");
  soundFor("play-and-record");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch(err => { throw new Error(micProblem(err)); });
  const shut = () => stream.getTracks().forEach(t => t.stop());          // the microphone's light goes off
  try { await context.audioWorklet.addModule("/ear.js"); } catch { shut(); throw new Error("The microphone didn't start"); }
  const from = context.createMediaStreamSource(stream), ear = new AudioWorkletNode(context, "ear", { numberOfOutputs: 0 });
  from.connect(ear);
  let hear: ((part: Float32Array) => void) | null = null, stop = () => {};

  const listen: Ear["listen"] = ({ nothing, firm }) => {
    stop();
    const parts: Float32Array[] = [], hears = listener({ quiet: QUIET, nothing, ...(firm ? FIRM : {}) });
    let ms = 0, spoke = false, said: (b: Blob | null) => void = () => {}, starts: (yes: boolean) => void = () => {};
    const began = new Promise<boolean>(done => { starts = done; }), sound = new Promise<Blob | null>(done => { said = done; });
    const end = (kept: boolean) => { if (hear !== take) return; hear = null; stop = () => {}; onLevel(0); starts(kept); said(kept && parts.length ? file(parts, context.sampleRate) : null); };
    const take = (part: Float32Array) => {
      ms += STEP;
      const level = Math.sqrt(part.reduce((n, v) => n + v * v, 0) / part.length), now = hears(level, ms);
      onLevel(firm && !spoke ? 0 : Math.min(1, level * 8));
      parts.push(part);
      if (now === "nothing") end(false);
      else if (now === "waiting") { if (parts.length > BEFORE) parts.shift(); }
      else {
        if (!spoke) { spoke = true; starts(true); }
        if (now === "done" || parts.length > LONGEST) end(true);
      }
    };
    hear = take;
    stop = () => end(false);
    return { began, sound, speaks: () => spoke, send: () => end(true), drop: () => end(false) };
  };
  ear.port.onmessage = e => hear?.(e.data as Float32Array);
  stream.getAudioTracks()[0].addEventListener("ended", () => stop());    // unplugged, or a call came in
  return { listen, close: () => { stop(); from.disconnect(); ear.port.onmessage = null; shut(); } };
}
