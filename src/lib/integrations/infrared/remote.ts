import { AC_LABELS, acKey, MODES, WINDS, worded, type AcAbout, type AcKey } from "../ac";
import type { DeviceControl } from "../types";
import { shared } from "@/lib/shared";
import { firstState, guess, idOf, PROTOCOLS, versionOf, within, type Fit } from "./index";
import { lengthOf, tell, wantedNow } from "./teller";
import { EXTRAS, STORED, type AirKept, type AirSetup, type AirState, type Extra, type Protocol, type Signal, type Variant } from "./types";

// An air conditioner told in its own protocol: which one that is, what its remote has then, and what a press makes of its state

const UPPER = /^(LG|TCL|YRW)\d/;
const word = (w: string) => UPPER.test(w) || w.length < 3 ? w : w.charAt(0) + w.slice(1).toLowerCase();
// "MITSUBISHI_HEAVY_152" → "Mitsubishi Heavy 152"
export const protocolName = (p: Protocol) => p.name.replace(/_?AC(?=\d|_|$)/, " ").split(/[_ ]+/).filter(Boolean).map(word).join(" ");
export const versionName = (id: string) => { const x = versionOf(id)!; return [protocolName(x.p), x.v.name].filter(Boolean).join(" · "); };

// Every version there is, under each brand that has it
export const everyVersion = () => [...PROTOCOLS.values()].flatMap(p => p.variants.flatMap(v => p.brands.map(brand => ({ id: idOf(p, v), brand, name: versionName(idOf(p, v)), recorded: p.recorded }))));

// Its name says so, when no type was given
const AIR = /(^|[^a-z])(a\/?c|hvac)([^a-z]|$)|air.?con|klima|κλιματ/i;
// null: it isn't an air conditioner's, or nothing says that it is. type: the appliance its owner said it is for, if any; stored: its codes are enough
export function setupOf(type: string | undefined, codes: { name?: string; fn?: string; fits?: Fit[] }[], stored: boolean, kept: AirKept = {}, name = ""): Omit<AirSetup, "codes"> | null {
  const found = guess(codes), chosen = kept.use === STORED || !!versionOf(kept.use ?? "");
  if (type && type.toLowerCase() !== "ac" && !chosen) return null;
  // Buttons learned that say nothing of an air conditioner: a lamp's, a fan's
  if (!type && !chosen && !stored && codes.length && !found.ids.length && !AIR.test(name)) return null;
  const use = chosen ? kept.use === STORED ? null : kept.use! : stored ? null : found.ids[0] ?? null, p = use ? versionOf(use)!.p : null;
  return {
    use, chosen, stored, sure: found.sure, ...(p ? { power: p.power === "set" ? "set" : p.sure ? "sure" : "toggle" } : {}),
    versions: [...new Set([...found.ids, ...(use ? [use] : [])])].map(id => ({ id, name: versionName(id) })),
  };
}

const SWINGS: Record<string, string> = { off: "Off", on: "On", highest: "Highest", high: "High", middle: "Middle", low: "Low", lowest: "Lowest", farleft: "Far left", left: "Left", right: "Right", farright: "Far right", wide: "Wide" };
export function airControls(v: Variant, s: AirState): { controls: DeviceControl[]; ac: AcAbout } {
  const modes = Object.values(v.modes), temps = [...new Set(modes.flatMap(m => m.temps))].sort((a, b) => a - b), winds = [...new Set(modes.flatMap(m => m.winds))];
  const select = (k: AcKey, value: string, options: { value: string; label: string }[]): DeviceControl[] => options.length > 1 ? [{ type: "select", key: acKey(k), label: AC_LABELS[k], value, options }] : [];
  return {
    controls: [
      { type: "switch", key: acKey("power"), label: AC_LABELS.power, on: s.on },
      ...(temps.length ? [{ type: "number" as const, key: acKey("temp"), label: AC_LABELS.temp, value: s.temp, min: temps[0], max: temps.at(-1)!, step: temps.some(t => t % 1) ? 0.5 : 1, unit: "°C" }] : []),
      ...select("mode", s.mode, worded(MODES, Object.keys(v.modes), x => x)),
      ...select("wind", s.wind, worded(WINDS, winds, x => x)),
      ...select("swing", s.swing ?? "off", v.swing.map(value => ({ value, label: SWINGS[value] }))),
      ...select("side", s.side ?? "off", v.side.map(value => ({ value, label: SWINGS[value] }))),
      ...(Object.keys(EXTRAS) as Extra[]).filter(k => v.extras.includes(k)).map((k): DeviceControl => ({ type: "switch", key: acKey(k), label: AC_LABELS[k], on: !!s[k] })),
    ],
    ac: { whole: true, modes: v.modes },
  };
}

// What setting one thing makes of its state: whatever is set also turns it on. null: it doesn't have that
export function withAir(v: Variant, now: AirState, key: string, value: unknown): AirState | null {
  const k = key.slice(3) as AcKey, on = { ...now, on: true };
  if (k === "power") return typeof value === "boolean" ? { ...now, on: value } : null;
  if (k in EXTRAS) return v.extras.includes(k as Extra) && typeof value === "boolean" ? within(v, { ...on, [k]: value }) : null;
  // A mode that lacks what is asked for gives way to one that has it
  const has = (able: (m: Variant["modes"][string]) => boolean) => able(v.modes[now.mode]) ? now.mode : Object.keys(v.modes).find(m => able(v.modes[m]));
  if (k === "temp") { const mode = typeof value === "number" && has(m => m.temps.some(t => Math.abs(t - value) < 1)); return mode ? within(v, { ...on, mode, temp: value as number }) : null; }
  if (k === "wind") { const mode = has(m => m.winds.includes(String(value))); return mode ? within(v, { ...on, mode, wind: String(value) }) : null; }
  const able = k === "mode" ? Object.keys(v.modes) : k === "swing" ? v.swing : k === "side" ? v.side : [];
  return able.includes(String(value)) ? within(v, { ...on, [k]: value }) : null;
}

// ── Sending ──

// Where an air conditioner is: how to reach it, and what is kept of it
export interface AirLine { key: string; sender: string; kept(): AirKept; keep(k: AirKept): Promise<unknown>; emit(s: Signal): Promise<unknown> }

// Its state as shown: what was asked for last, even while that is still being sent
export const airNow = (key: string, v: Variant, kept: AirKept): AirState => within(v, wantedNow(key) ?? kept.going?.to ?? kept.state ?? firstState(v));

// One signal at a time for each sender: the next one waits until it is out
const senders = shared("infrared senders", () => new Map<string, Promise<unknown>>());
const BETWEEN = 100;
function inTurn(sender: string, s: Signal, emit: AirLine["emit"]) {
  const mine = (senders.get(sender) ?? Promise.resolve()).then(async () => { await emit(s); await new Promise(r => setTimeout(r, lengthOf(s) + BETWEEN)); });
  senders.set(sender, mine.catch(() => {}));
  return mine;
}

export async function tellAir(line: AirLine, id: string, to: AirState, press: boolean) {
  const { p, v } = versionOf(id)!, kept = line.kept();
  await tell(line.key, {
    p, v, now: within(v, kept.state ?? firstState(v)),
    send: s => inTurn(line.sender, s, line.emit),
    save: ({ state, going }) => { const { use } = line.kept(); return line.keep({ ...(use ? { use } : {}), state, ...(going ? { going } : {}) }); },
  }, to, press);
}

// A sequence a restart cut short: finished while it still means something, else it was left running by the first signal
const LATE = 10 * 60_000;
export async function finishAir(line: AirLine, id: string) {
  const { going, ...kept } = line.kept(), x = versionOf(id);
  if (!going || !x || wantedNow(line.key)) return;
  if (Date.now() - going.at < LATE) return tellAir(line, id, within(x.v, going.to), true);
  await line.keep({ ...kept, state: { ...(kept.state ?? firstState(x.v)), ...x.p.sure?.state(x.v), on: true } });
}
