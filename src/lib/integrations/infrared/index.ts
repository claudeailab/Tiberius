import { heard, signalFor, type Heard, type LibraryState } from "./library";
import { kelon168 } from "./kelon168";
import listed from "./protocols.json" with { type: "json" };
import { stateIn } from "../ac";
import type { AirState, Extra, Protocol, Variant } from "./types";

// Every protocol an air conditioner can be told in, each an entry of its own (types.ts → Protocol): those of the library,
// described in protocols.json by sending and reading back each setting (vendor/irremoteesp8266/describe.mts), and those
// written here. One more is a line in ENTRIES

type Temps = number[] | { from: number; to: number; step: number };
interface Listed {
  brands: string[]; recorded: boolean;
  variants: { key: string; name?: string; reads: number[]; power: string; fans: Record<string, string>; modes: Record<string, { temps: Temps; winds: string[] }>; swing: string[]; side: string[]; extras: string[] }[];
}
const list = (t: Temps) => Array.isArray(t) ? t : Array.from({ length: Math.round((t.to - t.from) / t.step) + 1 }, (_, n) => t.from + n * t.step);

// Kept until it is asked for: a state in the library's words and back
function ofLibrary(key: string, l: Listed, sure?: (p: Protocol) => Protocol["sure"]): Protocol[] {
  // Versions that differ in how power works are entries of their own
  return [...new Set(l.variants.map(v => v.power))].map((power): Protocol => {
    const mine = l.variants.filter(v => v.power === power), about = new Map(mine.map(v => [v.key, v]));
    const to = (v: Listed["variants"][number], s: AirState): LibraryState => ({ ...s, fan: v.fans[s.wind] ?? "auto" });
    const from = (v: Listed["variants"][number], { fan, ...s }: LibraryState): AirState => ({ ...s, wind: Object.keys(v.fans).find(w => v.fans[w] === fan) ?? "auto" });
    const p: Protocol = {
      key: mine.length === l.variants.length ? key : `${key}_${power === "toggle" ? mine[0].name : "OTHERS"}`, name: key, brands: l.brands, recorded: l.recorded, power: power as Protocol["power"],
      variants: mine.map(v => ({ key: v.key, name: v.name && `Remote ${v.name}`, modes: Object.fromEntries(Object.entries(v.modes).map(([m, x]) => [m, { temps: list(x.temps), winds: x.winds }])), swing: v.swing, side: v.side, extras: v.extras as Extra[] })),
      read(timings, all) {
        const h = (all as Heard[]).find(x => x.protocol === key && x.state);
        if (!h) return [];
        return mine.filter(v => v.reads.includes(h.model)).map(v => {
          const state = from(v, h.state!), again = heard(signalFor(key, Number(v.key), h.state!, h.state!).timings, { protocol: key, model: Number(v.key), state: h.state! }, h.at)[0];
          return { variant: v.key, state, far: again ? apart(h.data, again.data) : h.bits };
        });
      },
      write(v, next, before) { const a = about.get(v.key)!; return signalFor(key, Number(v.key), to(a, next), to(a, before)); },
    };
    return { ...p, ...(sure ? { sure: sure(p) } : {}) };
  });
}
const apart = (a: string, b: string) => [...a].reduce((n, x, at) => n + (parseInt(x, 16) ^ parseInt(b[at] ?? "0", 16)).toString(2).replaceAll("0", "").length, 0);

// Kelon's shorter protocol, by the library (IRKelonAc::ensurePower): Smart always turns it on
const smart = (p: Protocol): Protocol["sure"] => {
  const state = (): AirState => ({ on: true, mode: "auto", temp: 26, wind: "auto", swing: "off" });
  return { wait: 5000, state, start: v => p.write(v, state(), state()) };
};
const SURE: Record<string, (p: Protocol) => Protocol["sure"]> = { KELON: smart };

const ENTRIES: Protocol[] = [...Object.entries(listed as unknown as Record<string, Listed>).flatMap(([key, l]) => ofLibrary(key, l, SURE[key])), kelon168];
export const PROTOCOLS: ReadonlyMap<string, Protocol> = new Map(ENTRIES.map(p => [p.key, p]));

// ── One version of a protocol, in one word: "KELON168:18" ──

export function versionOf(id: string): { p: Protocol; v: Variant } | null {
  const [key, variant] = id.split(":"), p = PROTOCOLS.get(key), v = p?.variants.find(x => x.key === variant);
  return p && v ? { p, v } : null;
}
export const idOf = (p: Protocol, v: Variant) => `${p.key}:${v.key}`;

// ── Which one a remote speaks ──

// One way to read a stored signal: far, how many bits it differs from what would be sent for the same
export interface Fit { id: string; far: number; state: AirState }

const SAID = 3;                                           // versions further off than this many times the nearest are left out when it is unsure
export function fitsOf(timings: number[]): Fit[] {
  // The longest message counts: the start of one protocol's can be another's whole one (Bosch's is Coolix's with more after it)
  const every = heard(timings), most = Math.max(...every.map(h => h.bits)), all = every.filter(h => h.bits === most);
  return ENTRIES.flatMap(p => p.read(timings, all).map(r => ({ id: `${p.key}:${r.variant}`, far: r.far, state: r.state })));
}

export interface Guess { id: string; far: number; agrees: number }
// From every signal stored for a remote, learned or imported: one is enough. A code whose name says its setting
// ("cool_auto_26") tells versions apart that send the same signal for different settings.
// ids: the likeliest first; sure: there is only one it can be
export function guess(codes: { name?: string; fn?: string; fits?: Fit[] }[]): { ids: string[]; sure: boolean } {
  const sums = new Map<string, Guess & { hits: number; not: number }>();
  for (const c of codes) {
    const said = [c.fn, c.name].map(n => n ? stateIn(n) : null).find(s => s?.temp !== undefined || s?.mode);
    for (const f of c.fits ?? []) {
      const s = sums.get(f.id) ?? { id: f.id, far: 0, agrees: 0, hits: 0, not: 0 };
      s.hits++; s.far += f.far;
      if (said) {
        // A mode without a temperature says one all the same, and it isn't the name's
        const temps = versionOf(f.id)?.v.modes[f.state.mode]?.temps.length, wrong = (said.mode && said.mode !== f.state.mode) || (said.temp !== undefined && !!temps && said.temp !== f.state.temp);
        if (wrong) s.not++; else s.agrees++;
      }
      sums.set(f.id, s);
    }
  }
  let list = [...sums.values()];
  const named = list.filter(s => s.agrees && !s.not);
  if (named.length) list = named;
  list.sort((a, b) => (b.agrees - b.not) - (a.agrees - a.not) || b.hits - a.hits || a.far / a.hits - b.far / b.hits);
  const [top] = list;
  if (!top) return { ids: [], sure: false };
  // The nearest protocol is it; its versions that can't be told apart are what is left to try
  const key = top.id.split(":")[0], alike = PROTOCOLS.get(key)!.alike, rivals = list.filter(s => s.id.startsWith(`${key}:`) && s.agrees === top.agrees && s.not === top.not && (alike || s.far === top.far));
  return { ids: [...rivals, ...list.filter(s => !rivals.includes(s) && s.far / s.hits <= Math.max(8, SAID * top.far / top.hits))].map(s => s.id), sure: rivals.length === 1 };
}

// ── A state, as far as a version has it ──

const near = (all: number[], v: number) => all.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a);
export function within(v: Variant, s: AirState): AirState {
  const modes = Object.keys(v.modes), mode = modes.includes(s.mode) ? s.mode : modes[0], { temps, winds } = v.modes[mode];
  const place = (list: string[], now?: string) => list.length ? now && list.includes(now) ? now : list.includes("off") ? "off" : list[0] : undefined;
  return { ...s, mode, temp: temps.length ? near(temps, s.temp) : s.temp, wind: !winds.length || winds.includes(s.wind) ? s.wind : winds[0], swing: place(v.swing, s.swing), side: place(v.side, s.side) };
}
// Before anything is known: its display lit, if that can be chosen
export const firstState = (v: Variant): AirState => within(v, { on: false, mode: "cool", temp: 24, wind: "auto", light: true, beep: true });

