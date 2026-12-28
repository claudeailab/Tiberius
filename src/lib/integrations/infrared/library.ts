import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shared } from "@/lib/shared";
import type { AirState, Signal } from "./types";

// IRremoteESP8266 (vendor/irremoteesp8266), which knows how air conditioners' remotes speak, as WebAssembly: a file of its
// own, so that it can be replaced (LGPL-2.1). Everything it is asked goes through here

interface Exports {
  memory: WebAssembly.Memory; _initialize?: () => void;
  numbersAt(): number; textAt(): number; fields(): number; frequency(): number;
  recognise(n: number, known: number, tolerance: number, which: number): number; encode(known: number): number; bytes(type: number, n: number): number; value(type: number, high: number, low: number, bits: number): number;
  models(type: number): number; protocols(): number;
}
const FILE = ["vendor", "irremoteesp8266", "ac.wasm"];
const loaded = shared("infrared library", () => ({ at: null as null | { x: Exports; types: Record<string, number> } }));
function library() {
  if (loaded.at) return loaded.at;
  const code = new WebAssembly.Module(readFileSync(join(/* turbopackIgnore: true */ process.cwd(), ...FILE)));
  // It has no files, clock or output to ask for: whatever it asks of the system is refused (8: bad file)
  const none = Object.fromEntries(WebAssembly.Module.imports(code).map(i => [i.name, () => 8]));
  const x = new WebAssembly.Instance(code, { wasi_snapshot_preview1: none }).exports as unknown as Exports;
  x._initialize?.();
  return loaded.at = { x, types: JSON.parse(textOf(x, x.protocols())) as Record<string, number> };
}
const numbers = (x: Exports) => new Int32Array(x.memory.buffer, x.numbersAt(), 8192);
const textOf = (x: Exports, length: number) => new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.textAt(), Math.max(0, length)));
const signalOf = (x: Exports, n: number): Signal => {
  if (n <= 0) throw new Error("This protocol can't send that");
  return { timings: [...numbers(x).subarray(0, n)], freq: x.frequency() || 38_000 };
};

export const libraryProtocols = () => Object.keys(library().types);
export const modelsOf = (protocol: string) => { const { x, types } = library(); return JSON.parse(textOf(x, x.models(types[protocol]))) as Record<string, string>; };

// ── A state in the library's terms: its fields in the order of stdAc::state_t ──

const MODES = ["auto", "cool", "heat", "dry", "fan"];
export const FANS = ["auto", "min", "low", "medium", "high", "max", "mediumhigh"];
export const SWINGS: Record<string, number> = { off: -1, on: 0, highest: 1, high: 2, uppermiddle: 6, middle: 3, low: 4, lowest: 5 };
export const SIDES: Record<string, number> = { off: -1, on: 0, farleft: 1, left: 2, middle: 3, right: 4, farright: 5, wide: 6 };
// Its on and off settings, with their place among the fields
export const FLAGS = { quiet: 9, turbo: 10, eco: 11, light: 12, ion: 13, clean: 14, beep: 15, sleep: 16 } as const;
export type Flag = keyof typeof FLAGS;
const nameIn = (list: Record<string, number>, n: number) => Object.keys(list).find(k => list[k] === n);

// fan: the library's own word for a speed
export type LibraryState = Omit<AirState, "wind"> & { fan: string };
function toFields(protocol: string, model: number, s: LibraryState): number[] {
  const f = [library().types[protocol], model, Number(s.on), MODES.indexOf(s.mode), Math.round(s.temp * 10), 1, Math.max(0, FANS.indexOf(s.fan)), SWINGS[s.swing ?? "off"] ?? -1, SIDES[s.side ?? "off"] ?? -1];
  for (const k of Object.keys(FLAGS) as Flag[]) f[FLAGS[k]] = k === "sleep" ? s.sleep ? 0 : -1 : Number(!!s[k]);
  return [...f, -1];
}
function fromFields(f: number[]): LibraryState {
  const flags = Object.fromEntries((Object.keys(FLAGS) as Flag[]).map(k => [k, k === "sleep" ? f[FLAGS.sleep] >= 0 : f[FLAGS[k]] === 1]));
  const temp = f[4] / 10;
  return { on: f[2] === 1, mode: MODES[f[3]] ?? "auto", temp: f[5] ? temp : Math.round((temp - 32) / 1.8), fan: FANS[f[6]] ?? "auto", swing: nameIn(SWINGS, f[7]) ?? "off", side: nameIn(SIDES, f[8]) ?? "off", ...flags };
}

export interface Heard { protocol: string; bits: number; data: string; model: number; state: LibraryState | null; at: number }
interface Raw { at: number; name: string; bits: number; data: string; state?: number[] }

// A signal as a receiver hears it: from its first mark to its last, neighbours of one kind together
function heardOf(timings: number[]): number[] {
  const out: number[] = [];
  for (const t of timings) {
    if (!t || (!out.length && t < 0)) continue;
    if (out.length && (out.length % 2 === 1) === t > 0) out[out.length - 1] += Math.abs(t); else out.push(Math.abs(t));
  }
  return out.length % 2 ? out : out.slice(0, -1);
}

// What the library makes of one message, in the order it tries its protocols: a second try is less strict, for a poor
// recording. A few protocols want the pause after the last mark, or the space of the last bit where nothing marks the end
const ENDS = [0, 100_000, 900, 2200];
const TOLERANCES = [25, 40];
export function heard(timings: number[], before?: { protocol: string; model: number; state: LibraryState }, which = -1): Heard[] {
  const { x, types } = library(), signal = heardOf(timings);
  if (signal.length < 20 || signal.length > 4000) return [];
  for (const tolerance of TOLERANCES) for (const end of ENDS) {
    const all = end ? [...signal, end] : signal;
    numbers(x).set([...all, ...(before ? toFields(before.protocol, before.model, before.state) : [])]);
    // Argo's short message is only the room's temperature; Kelon's all start with 83 06, which the library doesn't ask
    const found = (JSON.parse(textOf(x, x.recognise(all.length, before ? 1 : 0, tolerance, which))) as Raw[])
      .filter(r => r.name in types && !(r.name === "ARGO" && r.bits < 96) && !(r.name === "KELON" && !r.data.endsWith("0683")));
    if (found.length) return found.map(r => ({ at: r.at, protocol: r.name, bits: r.bits, data: r.data, model: r.state?.[1] ?? -1, state: r.state ? fromFields(r.state) : null }));
  }
  return [];
}

// The state a signal leads to. Some remotes send a second message for one setting (a swing that is only turned round):
// then the messages count one after the other, each sent twice counting once
const PAUSE = 5000;
export function stateAfter(protocol: string, model: number, timings: number[], before: LibraryState): LibraryState | null {
  const all = heard(timings, { protocol, model, state: before }), whole = all.find(h => h.protocol === protocol && h.state);
  // Bosch turns off with Coolix's own signal for it
  if (!whole) return protocol === "BOSCH144" && all.some(h => h.protocol === "COOLIX" && h.state && !h.state.on) ? { ...before, on: false } : null;
  const cuts = timings.flatMap((t, n) => t <= -PAUSE ? [n] : []), parts = [-1, ...cuts].map((c, n) => timings.slice(c + 1, cuts[n])).filter(p => p.length >= 20);
  if (parts.length < 2) return whole.state;
  let state = before, last = "";
  for (const part of parts) {
    const h = heard(part, { protocol, model, state }, whole.at)[0];
    if (!h?.state) return whole.state;   // the pauses are inside one message
    if (h.data !== last) state = h.state;
    last = h.data;
  }
  return state;
}

export function signalFor(protocol: string, model: number, next: LibraryState, before: LibraryState): Signal {
  const { x } = library();
  numbers(x).set([...toFields(protocol, model, next), ...toFields(protocol, model, before)]);
  return signalOf(x, x.encode(1));
}
export function signalOfBytes(protocol: string, bytes: number[]): Signal {
  const { x, types } = library();
  numbers(x).set(bytes);
  return signalOf(x, x.bytes(types[protocol], bytes.length));
}
export function signalOfValue(protocol: string, value: bigint, bits: number): Signal {
  const { x, types } = library();
  return signalOf(x, x.value(types[protocol], Number(value >> BigInt(32)) | 0, Number(value & BigInt(0xffffffff)) | 0, bits));
}
