import { AC_LABELS } from "./ac";
import type { Device, DeviceControl } from "./types";

// The infrared remotes of a Tuya hub (developer.tuya.com → IR Control Hub Open Service). The account lists each remote as
// a device, but with nothing to press: its buttons, and an air conditioner's modes and temperatures, are only in that
// service, which the owner's cloud project needs to have. Remotes rarely change and the free plan counts every call, so
// they are read once an hour, and a remote's buttons once a day.

export interface TuyaRemote {
  id: string; name: string; category?: number; brand?: string;
  keys: { key: string; id?: number; name: string }[];
  ac?: { modes: { value: string; label: string }[]; winds: { value: string; label: string }[]; min: number; max: number };
  at: number;                                   // when its buttons were read
}
export interface TuyaHub { at: number; remotes: TuyaRemote[]; problem?: string }
export type AcState = Partial<Record<"power" | "mode" | "temp" | "wind", string>>;
export type TuyaCall = <T>(method: "GET" | "POST", path: string, body?: unknown) => Promise<T>;

export const isIrHub = (category?: string) => category === "wnykq";
const HOUR = 3600_000, DAY = 24 * HOUR;
export const hubIsOld = (h?: TuyaHub) => Date.now() - (h?.at ?? 0) > HOUR;

const MODES: Record<string, string> = { 0: "Cool", 1: "Heat", 2: "Automatic", 3: "Fan only", 4: "Dry" };
const WINDS: Record<string, string> = { 0: "Automatic", 1: "Low", 2: "Medium", 3: "High" };
const latin = (s?: string) => s?.trim() && !/[^\u0000-\u024f\u2000-\u206f]/.test(s) ? s.trim() : undefined;
const words = (s: string) => { const t = s.replace(/[_\s]+/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const at = (hub: string, rest: string) => `/v2.0/infrareds/${encodeURIComponent(hub)}/${rest}`;

interface Keys {
  key_list?: { key?: string; key_id?: number; key_name?: string }[];
  key_range?: { mode?: number; temp_list?: { temp?: number; fan_list?: { fan?: number }[] }[] }[];
}

function acOf(range: Keys["key_range"]): TuyaRemote["ac"] {
  const modes = (range ?? []).filter(m => m.mode !== undefined), temps = modes.flatMap(m => m.temp_list ?? []);
  const degrees = temps.map(t => t.temp).filter((t): t is number => typeof t === "number" && t > 0);
  if (!modes.length || !degrees.length) return undefined;
  const winds = [...new Set(temps.flatMap(t => t.fan_list ?? []).map(f => String(f.fan ?? "")).filter(Boolean))].sort();
  return {
    modes: modes.map(m => ({ value: String(m.mode), label: MODES[String(m.mode)] ?? `Mode ${m.mode}` })),
    winds: winds.map(value => ({ value, label: WINDS[value] ?? `Speed ${value}` })), min: Math.min(...degrees), max: Math.max(...degrees),
  };
}

export async function readHub(call: TuyaCall, hub: string, before?: TuyaHub): Promise<TuyaHub> {
  const known = new Map(before?.remotes.map(r => [r.id, r]));
  try {
    const list = await call<{ remote_id?: string; remote_name?: string; category_id?: number; brand_name?: string }[]>("GET", at(hub, "remotes"));
    const remotes: TuyaRemote[] = [];
    let problem: string | undefined;
    for (const r of list ?? []) {
      if (!r.remote_id) continue;
      const about = { id: r.remote_id, name: r.remote_name?.trim() || "Infrared remote", category: r.category_id, brand: latin(r.brand_name) }, was = known.get(r.remote_id);
      if (was && Date.now() - was.at < DAY) { remotes.push({ ...was, ...about }); continue; }
      try {
        const k = await call<Keys>("GET", at(hub, `remotes/${encodeURIComponent(r.remote_id)}/keys`));
        const keys = (k?.key_list ?? []).filter(x => x.key).map(x => ({ key: x.key!, id: x.key_id, name: latin(x.key_name) ?? x.key! }));
        remotes.push({ ...about, keys, ac: acOf(k?.key_range), at: Date.now() });
      } catch (err) {
        problem = why(err);
        remotes.push({ keys: [], at: 0, ...was, ...about });
      }
    }
    return { at: Date.now(), remotes, problem };
  } catch (err) { return { at: Date.now(), remotes: before?.remotes ?? [], problem: why(err) }; }
}

function why(err: unknown) {
  const said = err instanceof Error ? err.message : String(err);
  return /permission|subscri|authori[sz]ed|28841/i.test(said)
    ? `The Tuya cloud project can't read the buttons of infrared remotes. Add the "IR Control Hub Open Service" to it (Tuya Developer Platform → Cloud → the project → Service API). ${said}` : `The buttons of its remotes couldn't be read: ${said}`;
}

export const REMOTE_KEY = /^(ir|ac):/;
const AC_KEYS = /^(switch|power|mode|temp|wind|fan|temperature|M|T|F)$/;

// What the account says about the remote, with what can be pressed. state: what an air conditioner was last told
export function withRemote(device: Device, r: TuyaRemote, hub: { id: string; name: string }, state: AcState = {}): Device {
  const controls: DeviceControl[] = [];
  if (r.ac) {
    const { modes, winds, min, max } = r.ac, temp = Number(state.temp);
    controls.push({ type: "switch", key: "ac:power", label: AC_LABELS.power, on: state.power === "1" });
    controls.push({ type: "number", key: "ac:temp", label: AC_LABELS.temp, value: temp >= min && temp <= max ? temp : null, min, max, step: 1, unit: "°C" });
    controls.push({ type: "select", key: "ac:mode", label: AC_LABELS.mode, value: state.mode ?? "", options: modes });
    if (winds.length) controls.push({ type: "select", key: "ac:wind", label: AC_LABELS.wind, value: state.wind ?? "", options: winds });
  }
  const labels = r.keys.map(k => words(k.name));
  controls.push(...r.keys.map((k, n) => ({ type: "button" as const, key: `ir:${k.key}`, label: labels.indexOf(labels[n]) === labels.lastIndexOf(labels[n]) ? labels[n] : `${labels[n]} (${k.key})` })));
  return {
    ...device, kind: r.ac ? "ac" : "remote", radio: "infrared",
    ...(r.ac ? { ac: { whole: false, modes: Object.fromEntries(r.ac.modes.map(m => [m.value, { temps: Array.from({ length: r.ac!.max - r.ac!.min + 1 }, (_, n) => r.ac!.min + n), winds: r.ac!.winds.map(w => w.value) }])) } } : {}), through: hub, controls: [...controls, ...device.controls.filter(c => !REMOTE_KEY.test(c.key) && !((r.ac || r.keys.length) && AC_KEYS.test(c.key)))],
    readings: r.ac ? device.readings.filter(x => !AC_KEYS.test(x.key)) : device.readings,
    details: [...(r.brand ? [{ label: "Brand", value: r.brand }] : []), ...device.details.filter(d => d.label !== "Brand").map(d => d.label === "Connection" ? { ...d, value: `Infrared, sent by ${hub.name}, through the Tuya cloud` } : d)],
  };
}

export async function pressRemote(call: TuyaCall, hub: string, r: TuyaRemote, key: string, value: unknown): Promise<AcState | null> {
  const [what, name] = [key.slice(0, 2), key.slice(3)], remote = encodeURIComponent(r.id);
  if (what === "ir") {
    const k = r.keys.find(x => x.key === name);
    if (!k) throw new Error("This remote has no such button any more");
    await call("POST", at(hub, `remotes/${remote}/raw/command`), { category_id: r.category, key: k.key, ...(k.id !== undefined ? { key_id: k.id } : {}) });
    return null;
  }
  const n = name === "power" ? typeof value === "boolean" ? Number(value) : NaN : name === "temp" ? typeof value === "number" ? value : NaN
    : (name === "mode" ? r.ac?.modes : name === "wind" ? r.ac?.winds : undefined)?.some(o => o.value === value) ? Number(value) : NaN;
  if (!r.ac || !Number.isInteger(n) || (name === "temp" && (n < r.ac.min || n > r.ac.max))) throw new Error("Unsupported action");
  await call("POST", at(hub, `air-conditioners/${remote}/command`), { code: name, value: n });
  return { [name]: String(n) };
}

export const acState = (call: TuyaCall, hub: string, r: TuyaRemote) => call<AcState>("GET", at(hub, `remotes/${encodeURIComponent(r.id)}/ac/status`));
