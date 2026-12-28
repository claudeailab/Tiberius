// Shared by the server and the pages (no Node imports): an air conditioner that is reached by infrared. Its remote sends its whole
// state with every press, so a controller keeps a code for each ("Cool 18°, fan auto", cool_22): up to a hundred. Here they
// become what an air conditioner has: on and off, a mode, a temperature and a fan speed, and the code that says so is found
import { shownValue } from "./state";
import type { Device, DeviceControl } from "./types";

import { EXTRAS, type Extra } from "./infrared/types";

export type AcKey = "power" | "mode" | "temp" | "wind" | "swing" | "side" | Extra;
export const acKey = (k: AcKey) => `ac:${k}`;
export const isAcKey = (key: string) => key.startsWith("ac:");
export const AC_LABELS: Record<AcKey, string> = { power: "Power", mode: "Mode", temp: "Target temperature", wind: "Fan speed", swing: "Swing", side: "Swing sideways", ...EXTRAS };
// What each mode can have. whole: every code is the whole state, so whatever is set also turns it on
export interface AcAbout { whole: boolean; modes: Record<string, { temps: number[]; winds: string[] }> }

export const MODES: Record<string, string> = { cool: "Cool", heat: "Heat", dry: "Dry", fan: "Fan only", auto: "Automatic" };
const MODE_WORDS: Record<string, string> = { cool: "cool", cooling: "cool", heat: "heat", heating: "heat", dry: "dry", dehumidify: "dry", "fan only": "fan", fan: "fan", auto: "auto", automatic: "auto", "heat cool": "auto" };
export const WINDS: Record<string, string> = { auto: "Automatic", quiet: "Quiet", low: "Low", mediumlow: "Medium low", medium: "Medium", mediumhigh: "Medium high", high: "High", turbo: "Turbo" };
const WIND_WORDS: Record<string, string> = { auto: "auto", automatic: "auto", quiet: "quiet", silent: "quiet", low: "low", min: "low", "medium low": "mediumlow", "low medium": "mediumlow", mid: "medium", med: "medium", medium: "medium", "medium high": "mediumhigh", high: "high", max: "high", turbo: "turbo" };
const longest = (words: object) => Object.keys(words).sort((a, b) => b.length - a.length).join("|");
const STATE = new RegExp(`^(?:mode )?(${longest(MODE_WORDS)})\\b(.*)$`), WIND = new RegExp(`\\b(?:fan )?(?:speed )?(${longest(WIND_WORDS)}|[1-9])\\b(?: (?:fan|speed))?`), SWING = /\bswing ?(on|off|auto|vertical|horizontal|both)?\b/;
const DEGREES = /\b([1-9]\d(?:\.5)?) ?(?:degrees?|deg|c|f)?\b/;

export interface AcState { mode?: string; temp?: number; wind?: string; swing?: string }
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();

// "Cool 18°, fan auto", "heat_21_high", "dry": the state a code stands for; null: it is another button
export function stateIn(name: string): AcState | null {
  const m = plain(name).match(STATE);
  if (!m) return null;
  let rest = m[2];
  const take = (r: RegExp) => { const x = rest.match(r); if (x) rest = rest.replace(x[0], " "); return x; };
  const temp = take(DEGREES), swing = take(SWING), wind = take(WIND);
  if (rest.trim() || (m[1] === "fan" && !wind && !temp)) return null;   // "Fan" alone is a button that changes the speed
  return { mode: MODE_WORDS[m[1]], ...(temp ? { temp: Number(temp[1]) } : {}), ...(wind ? { wind: WIND_WORDS[wind[1]] ?? wind[1] } : {}), ...(swing ? { swing: swing[1] ?? "on" } : {}) };
}

export interface AcCode { id: number; key: string; label: string; name: string; fn?: string }
export interface Kind { code: AcCode; state: AcState | null; power?: "on" | "off" | "toggle" }
const POWER: [RegExp, NonNullable<Kind["power"]>][] = [[/^((power|turn|switch) )?on$/, "on"], [/^((power|turn|switch) )?off$/, "off"], [/^(power|power toggle|on off|toggle)$/, "toggle"]];
const ENOUGH = 3;                                         // codes with a temperature: fewer are a few buttons someone learned

export function kindsOf(codes: AcCode[]): Kind[] {
  return codes.map((code): Kind => {
    const said = [code.fn, code.name].filter((x): x is string => !!x), power = said.map(plain).map(s => POWER.find(([r]) => r.test(s))?.[1]).find(Boolean);
    return { code, power, state: power ? null : said.map(stateIn).find(Boolean) ?? null };
  });
}
// null: too few to work with
export function acOf(codes: AcCode[]): Kind[] | null {
  const kinds = kindsOf(codes);
  return kinds.filter(k => k.state?.temp !== undefined).length >= ENOUGH ? kinds : null;
}

// What it was last told: the codes sent, the newest first. Off keeps what it was on
export function acNow(kinds: Kind[], sent: number[]): AcState & { on: boolean } {
  let now: AcState & { on: boolean } = { on: false };
  for (const id of [...sent].reverse()) {
    const k = kinds.find(x => x.code.id === id);
    if (k?.state) now = { ...k.state, on: true };
    else if (k?.power) now = { ...now, on: k.power === "toggle" ? !now.on : k.power === "on" };
  }
  return now;
}

const uniq = <T,>(list: (T | undefined)[]) => [...new Set(list.filter((x): x is T => x !== undefined))];
const inOrder = (names: Record<string, string>, found: string[]) => [...Object.keys(names).filter(n => found.includes(n)), ...found.filter(n => !(n in names)).sort()];
export const worded = (names: Record<string, string>, found: string[], otherwise: (v: string) => string) => inOrder(names, found).map(value => ({ value, label: names[value] ?? otherwise(value) }));
const first = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Its codes that are no state. "script_smart" is what a maker's own program is called in Shelly's list
export const buttonsIn = (kinds: Kind[]) => kinds.filter(k => !k.state && !k.power).map((k): DeviceControl => ({ type: "button", key: k.code.key, label: first(k.code.label.replace(/^script[ _]+/i, "")).replace(/^Power$/, "Power mode") }));

export function acControls(kinds: Kind[], now: ReturnType<typeof acNow>): { controls: DeviceControl[]; ac: AcAbout } {
  const states = kinds.flatMap(k => k.state ?? []), temps = uniq(states.map(s => s.temp)).sort((a, b) => a - b), modes = inOrder(MODES, uniq(states.map(s => s.mode)));
  const winds = uniq(states.map(s => s.wind)), swings = uniq(states.map(s => s.swing));
  const controls: DeviceControl[] = [];
  if (kinds.some(k => k.power === "off" || k.power === "toggle")) controls.push({ type: "switch", key: acKey("power"), label: AC_LABELS.power, on: now.on });
  controls.push({ type: "number", key: acKey("temp"), label: AC_LABELS.temp, value: now.temp ?? null, min: temps[0], max: temps.at(-1)!, step: temps.some(t => t % 1) ? 0.5 : 1, unit: temps[0] > 45 ? "°F" : "°C" });
  controls.push({ type: "select", key: acKey("mode"), label: AC_LABELS.mode, value: now.mode ?? "", options: worded(MODES, modes, first) });
  if (winds.length) controls.push({ type: "select", key: acKey("wind"), label: AC_LABELS.wind, value: now.wind ?? "", options: worded(WINDS, winds, v => `Speed ${v}`) });
  if (swings.length) controls.push({ type: "select", key: acKey("swing"), label: AC_LABELS.swing, value: now.swing ?? "", options: swings.map(value => ({ value, label: first(value) })) });
  controls.push(...buttonsIn(kinds));
  const about = (mode: string) => { const own = states.filter(s => s.mode === mode); return { temps: uniq(own.map(s => s.temp)).sort((a, b) => a - b), winds: inOrder(WINDS, uniq(own.map(s => s.wind))) }; };
  return { controls, ac: { whole: true, modes: Object.fromEntries(modes.map(m => [m, about(m)])) } };
}

// The code that sets one thing and leaves the rest as it is, as far as there is one: what was asked for counts most, then the
// mode, then the temperature. null: nothing it can do
export function codeFor(kinds: Kind[], now: ReturnType<typeof acNow>, key: string, value: unknown): { code: AcCode; now: ReturnType<typeof acNow> } | null {
  const k = key.slice(3) as "power" | keyof AcState, states = kinds.filter(x => x.state);
  const by = (power: Kind["power"]) => { const x = kinds.find(y => y.power === power); return x && { code: x.code, now: acNow(kinds, [x.code.id]) }; };
  if (k === "power") {
    if (typeof value !== "boolean") return null;
    if (!value) { const x = by("off") ?? by("toggle"); return x ? { code: x.code, now: { ...now, on: false } } : null; }
  } else if (k === "temp" ? typeof value !== "number" : !states.some(s => s.state![k] === value)) return null;
  const want = { mode: "cool", temp: 24, wind: "auto", ...now, ...(k === "power" ? {} : { [k]: value }) } as Required<AcState>;
  const weigh = (s: AcState) => (s.mode !== want.mode ? k === "mode" ? 1e6 : 1e4 : 0) + (s.wind !== want.wind ? k === "wind" ? 1e3 : 3 : 0) + (s.swing !== want.swing ? k === "swing" ? 1e3 : 2 : 0)
    + (s.temp === undefined ? k === "temp" ? 500 : 0 : Math.abs(s.temp - want.temp) * (k === "temp" ? 10 : 1));
  const best = states.reduce<Kind | null>((a, b) => !a || weigh(b.state!) < weigh(a.state!) ? b : a, null);
  return best && { code: best.code, now: { ...best.state!, on: true } };
}

// ── What the pages need ──

type Of<T extends DeviceControl["type"]> = Extract<DeviceControl, { type: T }>;
export function acParts(d: Device) {
  const get = <T extends DeviceControl["type"]>(k: AcKey, type: T) => d.controls.find((c): c is Of<T> => c.key === acKey(k) && c.type === type);
  return { power: get("power", "switch"), temp: get("temp", "number"), mode: get("mode", "select"), wind: get("wind", "select"), swing: get("swing", "select"), side: get("side", "select"),
    extras: d.controls.filter((c): c is Of<"switch"> => c.type === "switch" && isAcKey(c.key) && c.key !== acKey("power")), others: d.controls.filter((c): c is Of<"button"> => c.type === "button" && !c.key.startsWith("sys:")) };
}
export const wordOf = (c?: Of<"select">) => c?.options.find(o => o.value === c.value)?.label;

// "Cool · 22 °C", "Off"
export function acText(d: Device): string {
  const { power, temp, mode } = acParts(d);
  if (power && !power.on) return "Off";
  const able = d.ac?.modes[mode?.value ?? ""];
  return [wordOf(mode), temp && temp.value !== null && (!able || able.temps.length) && shownValue(temp, temp.value)].filter(Boolean).join(" · ") || "On";
}

// As it will be: shown at once, before it is sent
export function withAc(d: Device, key: string, value: boolean | string | number): Device {
  const { mode } = acParts(d), next = key === acKey("mode") ? String(value) : mode?.value ?? "", able = d.ac?.modes[next];
  return { ...d, controls: d.controls.map((c): DeviceControl => {
    if (c.key === key) return { ...c, ...(c.type === "switch" ? { on: value === true } : { value }) } as DeviceControl;
    if (c.key === acKey("power") && c.type === "switch" && d.ac?.whole) return { ...c, on: true };
    if (key !== acKey("mode") || !able) return c;
    if (c.key === acKey("temp") && c.type === "number" && c.value !== null && able.temps.length) return { ...c, value: nearest(able.temps, c.value) };
    if (c.key === acKey("wind") && c.type === "select" && able.winds.length && !able.winds.includes(c.value)) return { ...c, value: able.winds[0] };
    return c;
  }) };
}
export const nearest = (list: number[], v: number) => list.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a);

export async function sendAc(
  d: Device, key: string, value: boolean | string | number, run: (d: Device, key: string, label: string, value: boolean | number | string, valueLabel?: string) => Promise<boolean>, update: (f: (d: Device) => Device) => void,
) {
  const c = d.controls.find(x => x.key === key);
  if (!c) return false;
  update(now => withAc(now, key, value));
  const ok = await run(d, key, c.label, value, c.type === "number" ? shownValue(c, value as number) : c.type === "select" ? c.options.find(o => o.value === value)?.label : undefined);
  if (!ok) update(now => ({ ...now, controls: now.controls.map(x => isAcKey(x.key) ? d.controls.find(y => y.key === x.key) ?? x : x) }));
  return ok;
}
