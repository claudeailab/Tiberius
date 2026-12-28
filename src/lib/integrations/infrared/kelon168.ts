import { signalOfBytes } from "./library";
import type { AirState, Protocol, Signal, Variant } from "./types";

// Kelon168 (Hisense, Kelon): 21 bytes that start with 83 06, in groups of 6, 8 and 7. The library reads and sends the bytes
// but its common interface doesn't have the protocol, so what is in them is here. Its layout is the library's (ir_Kelon.h);
// what turns it on and off for sure, and the version that counts from 18°, were found out with a Hisense air conditioner.
// Each group's last byte is all the others XORed, from byte 2 on

const KEY = "KELON168";
const MODES = ["heat", "auto", "cool", "dry", "fan"];
const WINDS = ["auto", "high", "medium", "low"];                 // the speed's two bits: 1 is the fastest
const TEMP = 3, OFF_LIGHT = 0x20, POWER = 0x04, SLEEP = 0x08, SWING = [[2, 0x80], [8, 0x40]] as const, SUPER = 0x90;
const hex = (s: string) => s.split(" ").map(x => parseInt(x, 16));

// What the bytes nobody knows are, as recorded: with a state, with its Power button, and with Smart
interface Kind { from: number; to: number; state: number[]; power: number[]; smart: number[] }
const KINDS: Record<string, Kind> = {
  18: {
    from: 18, to: 32,
    state: hex("83 06 00 82 00 00 80 34 00 00 00 80 1A AC 00 06 00 00 08 00 0E"),
    power: hex("83 06 64 71 00 00 80 31 00 00 00 80 19 3D 00 01 00 00 08 00 09"),
    smart: hex("83 06 00 71 80 00 80 35 00 00 00 80 1A DE 00 17 00 00 08 00 1F"),
  },
  16: {
    from: 16, to: 30,
    state: hex("83 06 00 A2 00 00 80 00 00 00 00 80 18 00 20 06 00 00 28 00 00"),
    power: hex("83 06 04 A2 00 00 80 00 00 00 00 80 18 00 20 01 00 00 28 00 00"),
    smart: hex("83 06 00 71 00 00 80 00 00 00 00 80 18 00 20 0D 00 00 28 00 00"),
  },
};
const xor = (b: number[], from: number, to: number) => b.slice(from, to).reduce((a, x) => a ^ x, 0);
const summed = (bytes: number[]) => { const b = [...bytes]; b[13] = xor(b, 2, 13); b[20] = xor(b, 14, 20); return b; };
// Whirlpool's remotes send the same shape and sums; its byte 12 is empty, and this one's never is
const valid = (b: number[]) => b.length === 21 && b[12] !== 0 && b[0] === 0x83 && b[1] === 0x06 && b[13] === xor(b, 2, 13) && b[20] === xor(b, 14, 20);

function bytesOf(k: Kind, next: AirState, before: AirState): number[] {
  if (next.on !== before.on) return summed(k.power);
  if (next.mode === "auto") return summed(k.smart);
  const b = [...k.state], set = (at: number, bits: number, on?: boolean) => { b[at] = on ? b[at] | bits : b[at] & ~bits; };
  const temp = next.turbo ? next.mode === "heat" ? k.to : k.from : next.temp;
  b[2] = Math.max(0, WINDS.indexOf(next.turbo ? "high" : next.wind));
  b[TEMP] = (Math.min(k.to, Math.max(k.from, Math.round(temp))) - k.from) << 4 | Math.max(0, MODES.indexOf(next.mode));
  for (const [at, bit] of SWING) set(at, bit, next.swing === "on");
  set(2, SLEEP, next.sleep);
  set(5, SUPER, next.turbo);
  set(6, OFF_LIGHT, next.light === false);
  return summed(b);
}
function stateOf(k: Kind, b: number[]): AirState {
  const has = (at: number, bits: number) => (b[at] & bits) === bits;
  return {
    on: true, mode: MODES[b[TEMP] & 7] ?? "auto", temp: k.from + (b[TEMP] >> 4), wind: WINDS[b[2] & 3],
    swing: SWING.every(([at, bit]) => has(at, bit)) ? "on" : "off", sleep: has(2, SLEEP), turbo: has(5, SUPER), light: !has(6, OFF_LIGHT),
  };
}

const temps = (k: Kind) => Array.from({ length: k.to - k.from + 1 }, (_, n) => k.from + n);
const variant = (key: string): Variant => {
  const t = temps(KINDS[key]), able = { temps: t, winds: WINDS.filter((_, n) => n < 4).sort((a, b) => order(a) - order(b)) };
  return { key, name: `Temperatures from ${key}°`, modes: { cool: able, heat: able, dry: able, fan: { temps: [], winds: able.winds }, auto: { temps: [], winds: [] } }, swing: ["off", "on"], side: [], extras: ["turbo", "sleep", "light"] };
};
const order = (w: string) => ["auto", "low", "medium", "high"].indexOf(w);
const kind = (v: Variant) => KINDS[v.key];
const bits = (a: number[], b: number[], but: number[]) => a.reduce((n, x, at) => n + (but.includes(at) ? 0 : (x ^ b[at]).toString(2).replaceAll("0", "").length), 0);
const send = (b: number[]): Signal => signalOfBytes(KEY, b);

export const kelon168: Protocol = {
  key: KEY, name: KEY, brands: ["Hisense", "Kelon"], recorded: true, power: "toggle", alike: true,
  variants: [variant("18"), variant("16")],
  // Smart always leaves it running. What comes within about two seconds after it is missed
  sure: { wait: 5000, start: v => send(summed(kind(v).smart)), state: v => ({ ...stateOf(kind(v), kind(v).smart), on: true }) },
  read(_, heard) {
    const b = heard.filter(h => h.protocol === KEY).map(h => h.data.match(/../g)!.map(x => parseInt(x, 16))).find(valid);
    if (!b) return [];
    // Its clock (6, 7), the button that was pressed (12, 15) and the sums say nothing about which version it is
    return Object.entries(KINDS).map(([key, k]) => { const state = stateOf(k, b); return { variant: key, state, far: b[2] & POWER ? bits(b, k.power, [2, 3, 6, 7, 12, 13, 15, 20]) : bits(b, bytesOf(k, state, state), [6, 7, 12, 13, 15, 20]) }; });
  },
  write: (v, next, before) => send(bytesOf(kind(v), next, before)),
};
