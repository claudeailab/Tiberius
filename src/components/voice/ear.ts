// The microphone, open for one question (Dictate, the microphone button) or from the beginning of a conversation to its end,
// also while the answer is read, so that the person can interrupt it. What somebody says is written down while they say it
// (writer.ts), and kept until that has worked: else the recording is written down as a whole. Nothing is sent before they speak
import { listener } from "@/lib/voice/listener";
import { micProblem, soundFor, writeDown } from "./record";
import { addresses, openWriter, pcm, type Writer } from "./writer";

const RATE = 16_000, STEP = 50, BEFORE = 12, LONGEST = 120_000;   // Hz of a recording; ms of a part; parts kept from before somebody speaks; ms of one turn
// ms of silence that end what is said: a little more while it is told by the words when somebody has finished
const QUIET = 1300, QUIET_WRITTEN = 2600;
// While the answer is read: louder and longer than what the speaker leaves in the microphone
const FIRM = { floor: 0.035, least: 6 };

export interface Turn { began: Promise<boolean>; words: Promise<string | null>; speaks: () => boolean; send: () => void; drop: () => void }   // began: somebody speaks. words: "": a noise. false, null: nobody spoke
export interface Listens { nothing: number; quiet?: number; firm?: boolean; on: (words: string) => void }   // nothing, quiet: see listener(). on: the words so far
export interface Ear { listen: (o: Listens) => Turn; close: () => void }

function file(parts: Float32Array[], rate: number): Blob {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0)), head = new DataView(new ArrayBuffer(44));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const sound = pcm(all, rate, RATE), size = sound.byteLength, text = (from: number, t: string) => { for (let n = 0; n < t.length; n++) head.setUint8(from + n, t.charCodeAt(n)); };
  text(0, "RIFF"); head.setUint32(4, 36 + size, true); text(8, "WAVEfmt ");
  head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true); head.setUint32(24, RATE, true); head.setUint32(28, RATE * 2, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true);
  text(36, "data"); head.setUint32(40, size, true);
  return new Blob([head.buffer, sound.buffer as ArrayBuffer], { type: "audio/wav" });
}

// turns: somebody has finished when their words say so, or it is quiet; else only when it is quiet
export async function openEar(context: AudioContext, onLevel: (level: number) => void, turns: boolean): Promise<Ear> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("The microphone works only at Tiberius's HTTPS address");
  soundFor("play-and-record");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch(err => { throw new Error(micProblem(err)); });
  const shut = () => stream.getTracks().forEach(t => t.stop());          // the microphone's light goes off
  try { await context.audioWorklet.addModule("/ear.js"); } catch { shut(); throw new Error("The microphone didn't start"); }
  const gone = new AbortController(), next = addresses(turns, gone.signal);
  const from = context.createMediaStreamSource(stream), ear = new AudioWorkletNode(context, "ear", { numberOfOutputs: 0 });
  from.connect(ear);
  let hear: ((part: Float32Array) => void) | null = null, stop = () => {};

  const listen: Ear["listen"] = ({ nothing, quiet, firm, on }) => {
    stop();
    next.prepare();
    let writer: Writer | null = null, written = false, ms = 0, spoke = false, said: (b: string | null | Promise<string>) => void = () => {}, starts: (yes: boolean) => void = () => {};
    const parts: Float32Array[] = [], hears = listener({ quiet: quiet ?? (() => written ? QUIET_WRITTEN : QUIET), nothing, ...(firm ? FIRM : {}) });
    const began = new Promise<boolean>(done => { starts = done; }), words = new Promise<string | null>(done => { said = done; });
    words.catch(() => {});
    const whole = async (w: Writer | null) => {
      const live = await w?.finish();
      if (live || live === "") return live;
      return writeDown(file(parts, context.sampleRate), gone.signal).catch((err: Error) => { if (err.message === "Nothing was heard") return ""; throw err; });
    };
    const end = (kept: boolean) => {
      if (hear !== take) return;
      hear = null;
      stop = () => {};
      onLevel(0);
      starts(kept);
      if (kept && parts.length) said(whole(writer)); else { writer?.close(); said(null); }
    };
    const take = (part: Float32Array) => {
      ms += STEP;
      const level = Math.sqrt(part.reduce((n, v) => n + v * v, 0) / part.length), now = hears(level, ms);
      onLevel(firm && !spoke ? 0 : Math.min(1, level * 8));
      parts.push(part);
      if (now === "nothing") { end(false); return; }
      if (now === "waiting") { if (parts.length > BEFORE) parts.shift(); return; }
      if (!spoke) {
        spoke = true;
        starts(true);
        writer = openWriter(next.take(), context.sampleRate, { words: w => { if (hear === take) { written = turns; on(w); } }, turn: () => { if (turns) end(true); } });
        for (const p of parts) writer.hear(p);
      } else writer?.hear(part);
      if (now === "done" || parts.length * STEP > LONGEST) end(true);
    };
    hear = take;
    stop = () => end(false);
    return { began, words, speaks: () => spoke, send: () => end(true), drop: () => end(false) };
  };
  ear.port.onmessage = e => hear?.(e.data as Float32Array);
  stream.getAudioTracks()[0].addEventListener("ended", () => stop());    // unplugged, or a call came in
  return { listen, close: () => { stop(); gone.abort(); from.disconnect(); ear.port.onmessage = null; shut(); } };
}
