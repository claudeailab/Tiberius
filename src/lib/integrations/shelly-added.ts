import { shared } from "@/lib/shared";
import { acControls, acKey, acNow, acOf, buttonsIn, codeFor, isAcKey, kindsOf, type AcCode } from "./ac";
import { again } from "./again";
import { tracked } from "./coverage";
import { firstState, fitsOf, versionOf, within, type Fit } from "./infrared";
import { airControls, airNow, finishAir, setupOf, tellAir, versionName, withAir, type AirLine } from "./infrared/remote";
import { STORED, type AirKept, type AirSetup, type AirState } from "./infrared/types";
import { linkData, linkDataNow, saveLinkData, type ShellyLink } from "./links";
import { shellyModel } from "./shelly-models";
import type { Device, DeviceControl, DeviceReport, Reading } from "./types";
import { DEFAULT_DATETIME, formatDateTime } from "@/lib/datetime";

// What people add to a Shelly (its "dynamic components", ids 200 to 299; shelly-api-docs.shelly.cloud/gen2/DynamicComponents):
// - the infrared remotes of an IR Controller (irdevice, with an ircode for each button), Bluetooth devices near it
//   (bthomedevice, with a bthomesensor for each value) and radiator valves (blutrv): each is a device of its own here
// - virtual components (boolean, number, enum, text, button): the Shelly's own controls, under the names given to them
// The device's status has their values but not what they are: Shelly.GetComponents says that, a page at a time. It is read
// when the device connects, when something is added, changed or removed, and every ten minutes; what was read last is kept
// (links.ts), so a remote stays known while its controller is away. All of it exists only on the device's own API.

export interface ShellyAdded {
  key: string;                  // "irdevice:200"
  name?: string;
  uid?: string;                 // an infrared remote's or code's own id: component ids are used again after a deletion
  type?: string;                // irdevice: tv, ac, fan…; bthomesensor: sensor, binary_sensor
  model?: string;
  of?: number;                  // ircode: its remote's component id
  fn?: string;                  // ircode: power_on, volume_up…
  fits?: Fit[];                 // ircode: what its signal says in the protocols of air conditioners (the signal itself isn't kept)
  addr?: string;                // Bluetooth address
  what?: string;                // bthomesensor: temperature, window…
  unit?: string;
  min?: number; max?: number; step?: number;
  options?: { value: string; label: string }[];
  words?: [string, string];     // boolean: its own words for off and on
  fixed?: true;                 // only to be read
}
// names: by component ("switch:0"), only those people gave one
export interface ShellyKnown { names: Record<string, string>; version?: string }
type Status = Record<string, unknown>;
type Component = { key?: unknown; config?: Record<string, unknown>; status?: Record<string, unknown>; attrs?: Record<string, unknown> };

const MINE = /^(irdevice|ircode|bthomedevice|bthomesensor|blutrv|boolean|number|enum|text|button|group|presencezone|camerazone|object):(\d+)$/;
// Shown with the Shelly's own values, under the name given to it
const ZONES = /^(presencezone|camerazone|object):/;
const text = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : undefined;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
const idOf = (key: string) => Number(key.split(":")[1]);
const kindOf = (a: ShellyAdded) => a.key.split(":")[0];
const title = (word: string) => { const s = word.replace(/[_\s]+/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const bare = (addr: string) => addr.toLowerCase().replace(/[^0-9a-f]/g, "");

// A call to the device's own API; what it refuses is an error with its words
export async function shellyRpc<T>(ip: string, method: string, params: Record<string, unknown>, wait = 5000): Promise<T> {
  const res = await fetch(`http://${ip}/rpc`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: 1, method, params }), signal: AbortSignal.timeout(wait), cache: "no-store" });
  const json = await res.json().catch(() => null) as { result?: T; error?: { message?: string } } | null;
  if (!res.ok || !json || json.error) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
  return json.result as T;
}

function addedOf(c: Component): ShellyAdded | null {
  const m = typeof c.key === "string" ? c.key.match(MINE) : null;
  if (!m) return null;
  const config = obj(c.config), status = obj(c.status), attrs = obj(c.attrs), ui = obj(obj(config.meta).ui);
  const a: ShellyAdded = { key: m[0], name: text(config.name) };
  switch (m[1]) {
    case "irdevice": return { ...a, uid: text(status.uid), type: text(config.type), model: text(config.model) };
    case "ircode": return { ...a, uid: text(status.uid), of: num(config.device_id), fn: text(config.function) };
    case "bthomedevice": case "blutrv": return { ...a, addr: text(config.addr), model: text(attrs.model_idname) ?? text(attrs.model_name) };
    case "bthomesensor": return { ...a, addr: text(config.addr), of: num(config.obj_id) };
  }
  // access: what others than its owner may do; without it, everything
  const access = text(attrs.access) ?? text(config.access), role = text(attrs.role) ?? text(config.role);
  a.name ??= role && title(role);
  if (["label", "progressbar"].includes(String(ui.view)) || (access && !/[*w]/.test(access))) a.fixed = true;
  const titles = ui.titles;
  if (m[1] === "boolean" && Array.isArray(titles) && titles.length === 2 && titles.every(text)) a.words = [String(titles[0]), String(titles[1])];
  if (m[1] === "object") a.unit = text(ui.unit) ?? text(config.unit);
  if (m[1] === "number") Object.assign(a, { min: num(config.min), max: num(config.max), step: num(ui.step), unit: text(ui.unit) });
  if (m[1] === "enum" && Array.isArray(config.options)) a.options = config.options.map(String).map(value => ({ value, label: text(obj(titles)[value]) ?? title(value) }));
  return a;
}

// Bluetooth values are numbers of a list the device knows ("2": temperature, °C)
const objects = shared("shelly bluetooth objects", () => new Map<number, { what: string; type?: string; unit?: string }>());
async function nameValues(ip: string, list: ShellyAdded[]) {
  const sensors = list.filter(a => kindOf(a) === "bthomesensor" && a.of !== undefined);
  const ids = [...new Set(sensors.map(a => a.of!))].filter(id => !objects.has(id));
  for (let offset = 0; offset < ids.length;) {
    const r = await shellyRpc<{ objects?: { obj_id?: number; obj_name?: string; type?: string; unit?: string }[] }>(ip, "BTHome.GetObjectInfos", { obj_ids: ids, offset }).catch(() => null);
    if (!r?.objects?.length) break;
    for (const o of r.objects) if (o.obj_id !== undefined && o.obj_name) objects.set(o.obj_id, { what: o.obj_name, type: o.type, unit: o.unit?.replace("° ", "°") });
    offset += r.objects.length;
  }
  for (const a of sensors) Object.assign(a, objects.get(a.of!));
}

// What an air conditioner's codes say, however they came there: learned from its remote or imported from a file. A remote
// of something else isn't looked at
async function readSignals(ip: string, list: ShellyAdded[], signals: Map<string, unknown>) {
  const able = new Set(list.filter(a => kindOf(a) === "irdevice" && (!a.type || a.type.toLowerCase() === "ac")).map(a => idOf(a.key)));
  for (const c of list) {
    if (kindOf(c) !== "ircode" || !able.has(c.of!)) continue;
    const timings = signals.get(c.key) ?? (await shellyRpc<{ timings?: unknown }>(ip, "IRCode.GetConfig", { id: idOf(c.key) }).catch(() => null))?.timings;
    const fits = Array.isArray(timings) && timings.every(t => typeof t === "number") ? fitsOf(timings) : [];
    if (fits.length) c.fits = fits;
  }
}

export async function componentsOf(ip: string): Promise<ShellyAdded[]> {
  const list: ShellyAdded[] = [], signals = new Map<string, unknown>();
  for (let offset = 0; offset < 500;) {
    const r = await shellyRpc<{ components?: Component[]; total?: number }>(ip, "Shelly.GetComponents", { dynamic_only: true, include: ["config", "status"], offset });
    list.push(...(r.components ?? []).map(addedOf).filter(a => a !== null));
    for (const c of r.components ?? []) signals.set(String(c.key), obj(c.config).timings);
    offset += r.components?.length ?? 0;
    if (!r.components?.length || offset >= (r.total ?? 0)) break;
  }
  await nameValues(ip, list);
  await readSignals(ip, list, signals);
  return list;
}

// ── When it is read ──

const AGE = 10 * 60_000;
const reads = shared("shelly added read", () => new Map<string, { at: number; keys: string; running?: Promise<boolean> }>());
const keysIn = (status: Status) => Object.keys(status).filter(k => MINE.test(k)).sort().join(" ");
const idHere = (integrationId: number, d: ShellyLink) => `${integrationId}:${d.id}`;

export const addedTo = (integrationId: number, d: ShellyLink): ShellyAdded[] => linkDataNow(integrationId).shellyAdded?.[d.id] ?? [];

// What couldn't be asked of a device, by its id, with the reason: listed on its page until it can
const problems = shared("shelly problems", () => new Map<string, Map<string, string>>());
export function problem(id: string, what: string, err?: unknown) {
  const mine = problems.get(id) ?? new Map<string, string>();
  if (err === undefined) mine.delete(what); else mine.set(what, err instanceof Error ? err.message : String(err));
  if (mine.size) problems.set(id, mine); else problems.delete(id);
}
export const problemsOf = (id: string): DeviceReport["missed"] => [...problems.get(id) ?? []].map(([what, why]) => ({ what, why }));

// The names in a device's settings: Gen2+ has them by component, Gen1 in lists
export function namesIn(settings: unknown, g1: boolean): Record<string, string> {
  const all = obj(settings);
  const list: [string, unknown][] = g1 ? [["switch", all.relays], ["light", all.lights]].flatMap(([kind, of]) => (Array.isArray(of) ? of : []).map((x, n): [string, unknown] => [`${kind}:${n}`, x]))
    : Object.entries(all).filter(([k]) => /^[a-z0-9_]+:\d+$/.test(k));
  return Object.fromEntries(list.flatMap(([k, v]) => { const name = text(obj(v).name); return name ? [[k, name]] : []; }));
}

// The firmware a Gen2+ device has, from its settings ("20250604-102203/1.6.2-gbc2d3e1"): the cloud passes those on too
export const versionIn = (settings: unknown): string | undefined => text(obj(obj(obj(settings).sys).device).fw_id)?.match(/\/v?([^/]+?)(?:-g[0-9a-f]+)?$/)?.[1];

async function knownOf(d: ShellyLink): Promise<ShellyKnown> {
  if (d.gen === "G1") {
    const res = await fetch(`http://${d.ip}/settings`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { names: namesIn(await res.json(), true) };
  }
  const names = namesIn(await shellyRpc(d.ip!, "Shelly.GetConfig", {}), false);
  return { names, version: text(obj(await shellyRpc(d.ip!, "Shelly.GetDeviceInfo", {})).ver) };
}
export const knownTo = (integrationId: number, d: ShellyLink): ShellyKnown | undefined => linkDataNow(integrationId).shellyKnown?.[d.id];

// Software from before a method existed says so: then there is nothing to miss
const unknown = (err: unknown) => /no handler|HTTP 404/i.test(err instanceof Error ? err.message : "");

// Reads what is added to a device, and the names given to its parts, when that may have changed (always: something said it did). True: it did
export async function readAdded(integrationId: number, d: ShellyLink, status: Status, always = false): Promise<boolean> {
  if (!d.ip) return false;
  const id = idHere(integrationId, d), keys = keysIn(status), last = reads.get(id);
  if (last?.running) {
    if (!always) return last.running;
    await last.running;
  } else if (!always && last && last.keys === keys && Date.now() - last.at < AGE) return false;
  const running = (async () => {
    // One after the other: a small device answers few at once. What fails keeps what was read before
    const ask = async <T,>(what: string, job: Promise<T>) => {
      try { const r = await job; problem(d.id, what); return r; }
      catch (err) { problem(d.id, what, unknown(err) ? undefined : err); return null; }
    };
    const list = d.gen === "G1" ? null : await ask("What was added to it", componentsOf(d.ip!));
    const known = await ask("The names of its parts", knownOf(d));
    const data = await linkData(integrationId), all = data.shellyAdded ??= {}, about = data.shellyKnown ??= {};
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const news = [!!list && !same(all[d.id] ?? [], list), !!known && !same(about[d.id], known)];
    if (!news.some(Boolean)) return false;
    if (news[0]) {
      if (list!.length) all[d.id] = list!; else delete all[d.id];
      const remotes = new Set(list!.filter(a => kindOf(a) === "irdevice").map(a => addedId(d, a)));
      for (const id of Object.keys(data.infrared ?? {})) if (id.startsWith(`${d.id}-`) && !remotes.has(id)) delete data.infrared![id];
    }
    if (news[1]) about[d.id] = known!;
    await saveLinkData(integrationId, data);
    return true;
  })();
  reads.set(id, { at: Date.now(), keys, running });
  try { return await running; } finally {
    reads.set(id, { at: Date.now(), keys });
    finishAll(integrationId, d);
  }
}

// ── Presses ──

const EVENTS: Record<string, string> = {
  single_push: "pressed", double_push: "pressed twice", triple_push: "pressed three times", long_push: "held", long_double_push: "pressed twice and held", long_triple_push: "pressed three times and held",
  rotate_left: "turned left", rotate_right: "turned right",
};
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const NOT_PRESSED = "Not pressed";
export const PRESS_WORDS = [NOT_PRESSED, ...["single_push", "double_push", "triple_push", "long_push"].map(e => upper(EVENTS[e]))];
const presses = shared("shelly presses", () => new Map<string, { text: string; at: number; end?: ReturnType<typeof setTimeout> }>());
export const pressedAt = (at: string) => presses.get(at)?.text;
export const pressedAddresses = () => [...presses.keys()].filter(k => k.startsWith("ble:")).map(k => k.slice(4));

// A button without a state: told as it is pressed, "Not pressed" again 2 s later (as a display's side buttons).
// at: the device and its input, or a Bluetooth address: several Shellys may hear that one, so the same within half a second is the same press
export function press(at: string, event: unknown, button: number | undefined, show: () => void) {
  const how = EVENTS[String(event)], was = presses.get(at);
  if (!how) return;
  const said = button ? `Button ${button} ${how}` : upper(how);
  if (was?.text === said && at.startsWith("ble:") && Date.now() - was.at < 500) return;
  clearTimeout(was?.end);
  const say = (text: string, end?: ReturnType<typeof setTimeout>) => { presses.set(at, { text, at: Date.now(), end }); show(); };
  if (was?.text === said) say(NOT_PRESSED);   // the same again is a new press
  say(said, setTimeout(() => say(NOT_PRESSED), 2000).unref());
}

const BUTTONS = /^SB(BT|RC)-/, SEVERAL = /^SB(BT-\d04|RC-)/;
export const severalButtons = (code?: string) => SEVERAL.test(code ?? "");
export const isBleButton = (code?: string) => BUTTONS.test(code ?? "");

// The Bluetooth address and the button behind an event of an added component; null: not one of those
export function bleEvent(added: ShellyAdded[], e: { component?: unknown; idx?: unknown }): { addr: string; button?: number } | null {
  const c = added.find(a => a.key === e.component);
  if (!c?.addr || !/^bthome(device|sensor):/.test(c.key)) return null;
  const model = added.find(a => kindOf(a) === "bthomedevice" && a.addr && bare(a.addr) === bare(c.addr!))?.model, n = num(e.idx) ?? 0;
  return { addr: bare(c.addr), ...(n > 0 || severalButtons(model) ? { button: n + 1 } : {}) };
}

// ── When it was heard ──

// The date and time settings as last read: what a device says is made into text without waiting for them
export const clock = shared("shelly clock", () => ({ prefs: DEFAULT_DATETIME }));
// Seconds since 1970, or the cloud's "2026-01-31 12:00:00" (UTC)
export function heardRow(at: unknown): DeviceReport["more"] {
  const date = typeof at === "number" && at > 1e9 ? new Date(at * 1000) : typeof at === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at) ? new Date(`${at.replace(" ", "T")}Z`) : null;
  return date && !Number.isNaN(date.getTime()) ? [{ label: "Last heard", value: formatDateTime(date, clock.prefs) }] : [];
}

// ── The device's own controls ──

// Without what is shown by name here, or as a device of its own
export function withoutAdded<T extends Status>(status: T, added: ShellyAdded[]): T {
  const known = new Set(added.filter(a => !ZONES.test(a.key)).map(a => a.key));
  return known.size ? Object.fromEntries(Object.entries(status).filter(([k]) => !known.has(k))) as T : status;
}

const empty = (v: unknown) => v === null || v === undefined || v === "";

// Virtual components. Their keys start with "set:": a value people made up isn't what turns the device on and off
// more: those with nothing to show now, groups, and Bluetooth values of no device that was added
export function virtualsOf(status: Status, added: ShellyAdded[], local: boolean): { controls: DeviceControl[]; readings: Reading[]; more: DeviceReport["more"] } {
  const controls: DeviceControl[] = [], readings: Reading[] = [], more: DeviceReport["more"] = [];
  const homes = new Set(added.filter(a => a.addr && /^(bthomedevice|blutrv)$/.test(kindOf(a))).map(a => bare(a.addr!)));
  for (const a of added) {
    const kind = kindOf(a), value = obj(status[a.key]).value, label = a.name ?? `${title(kind)} ${idOf(a.key)}`, key = `set:${a.key}`, set = local && !a.fixed;
    if (kind === "button") { if (set) controls.push({ type: "button", key, label }); continue; }
    if (kind === "bthomesensor" && a.what !== "button" && a.of !== 58 && !(a.addr && homes.has(bare(a.addr)))) {
      const what = a.name ?? title(a.what ?? "value");
      if (empty(value)) more.push({ label: what, value: "—" }); else readings.push({ key: a.key, label: what, value: saidBy(a, value), group: "sensor", track: typeof value === "boolean" });
    }
    if (kind === "group" && Array.isArray(value)) more.push({ label, value: value.map(k => added.find(x => x.key === k)?.name ?? String(k)).join(", ") || "—" });
    if (!["boolean", "number", "enum", "text"].includes(kind) || !(a.key in status)) continue;
    if (set && kind === "boolean") controls.push({ type: "switch", key, label, on: value === true });
    else if (set && kind === "enum" && a.options?.length) controls.push({ type: "select", key, label, value: text(value) ?? "", options: a.options });
    else if (set && kind === "number" && a.min !== undefined && a.max !== undefined) controls.push({ type: "number", key, label, value: num(value) ?? null, min: a.min, max: a.max, step: a.step || 1, unit: a.unit });
    else if (empty(value)) more.push({ label, value: "—" });
    else {
      readings.push({ key: a.key, label, group: "sensor", track: kind === "boolean" || kind === "enum",
        value: kind === "boolean" ? (a.words ?? ["Off", "On"])[value ? 1 : 0] : kind === "enum" ? a.options?.find(o => o.value === value)?.label ?? String(value) : `${String(value)}${a.unit ? ` ${a.unit}` : ""}` });
    }
  }
  return { controls, readings, more };
}

// ── Devices of their own ──

const REMOTES: Record<string, string> = { tv: "TV", ac: "Air conditioner", fan: "Fan", light: "Light", audio: "Audio", projector: "Projector", media_player: "Media player", heater: "Heater" };

// "power_on" → "Power on"; a name someone gave stays as it is
const labelOf = (c: ShellyAdded) => { const name = c.name ?? c.fn ?? `Button ${idOf(c.key)}`; return /^[a-z0-9_]+$/.test(name) ? title(name) : name; };
const codeKey = (c: ShellyAdded) => `ir:${c.uid ?? idOf(c.key)}`;

const codeOf = (c: ShellyAdded): AcCode => ({ id: idOf(c.key)!, key: codeKey(c), label: labelOf(c), name: c.name ?? "", fn: c.fn });
// The codes it sent last, the newest first (up to 15), whoever asked for them
const sentTo = (status: unknown) => ((obj(status).last_emitted ?? []) as { id?: number }[]).flatMap(x => x.id ?? []);

const addedId = (d: ShellyLink, r: ShellyAdded) => `${d.id}-${r.uid ?? idOf(r.key)}`;
function setupFor(r: ShellyAdded, codes: ShellyAdded[], kept?: AirKept): AirSetup | null {
  const ac = acOf(codes.map(codeOf)), s = setupOf(r.type, codes, !!ac, kept, r.name);
  return s && { ...s, codes: s.use || ac ? kindsOf(codes.map(codeOf)).filter(k => k.state || k.power).map(k => ({ type: "button", key: k.code.key, label: k.code.label })) : [] };
}

function remote(id: string, r: ShellyAdded, added: ShellyAdded[], status: Status, kept: AirKept = {}): Pick<Device, "id" | "name" | "model" | "kind" | "radio" | "controls" | "readings" | "ac" | "infrared"> & { about: [string, string][] } {
  // On and off first, whatever the order they were added in
  const codes = added.filter(c => kindOf(c) === "ircode" && c.of === idOf(r.key)).sort((a, b) => Number(/^power/i.test(b.fn ?? b.name ?? "")) - Number(/^power/i.test(a.fn ?? a.name ?? "")));
  // Two by one name are told apart by what they do ("power": power_on, power_off), else by a number
  const named = codes.map(labelOf), labels = codes.map((c, n) => c.fn && named.filter(l => l === named[n]).length > 1 ? title(c.fn) : named[n]);
  const again = (n: number) => labels.indexOf(labels[n]) === labels.lastIndexOf(labels[n]) ? "" : ` ${labels.slice(0, n + 1).filter(l => l === labels[n]).length}`;
  const [sent] = sentTo(status[r.key]);
  const last = codes.findIndex(c => idOf(c.key) === sent);
  // An air conditioner's codes are its states: an air conditioner, not a hundred buttons
  const ac = acOf(codes.map(codeOf));
  const appliance = r.type && (REMOTES[r.type.toLowerCase()] ?? title(r.type));
  const about: [string, string][] = r.model ? [["Codes for", r.model]] : [];
  const infrared = setupFor(r, codes, kept) ?? undefined, version = infrared?.use && versionOf(infrared.use);
  const cooler = { id, name: r.name ?? "Air conditioner", model: "Infrared remote", kind: "ac" as const, radio: "infrared" as const, readings: [], about, infrared };
  if (version) {
    const own = airControls(version.v, airNow(id, version.v, kept));
    return { ...cooler, ...own, controls: [...own.controls, ...buttonsIn(kindsOf(codes.map(codeOf)))] };
  }
  if (ac) return { ...cooler, ...acControls(ac, acNow(ac, sentTo(status[r.key]))) };
  return {
    infrared,
    id, name: r.name ?? "Infrared remote", model: appliance ? `${appliance} remote` : "Infrared remote", kind: "remote", radio: "infrared",
    controls: codes.map((c, n) => ({ type: "button", key: codeKey(c), label: `${labels[n]}${again(n)}` })),
    readings: last < 0 ? [] : [{ key: "last", label: "Last button sent", value: `${labels[last]}${again(last)}`, group: "sensor" }],
    about,
  };
}

const OPENS = /^(door|garage_door|window|opening)$/, SEEN = /^(motion|occupancy|presence|smoke|gas|carbon_monoxide|moisture|vibration|tamper|sound|moving|problem|safety|cold|heat|light)$/;

// A Bluetooth value in words
const saidBy = (s: ShellyAdded, value: unknown) => {
  const what = s.what ?? "value";
  return typeof value === "boolean" ? OPENS.test(what) ? (value ? "Open" : "Closed") : SEEN.test(what) ? (value ? "Detected" : "Clear") : value ? "On" : "Off" : `${value}${s.unit ? ` ${s.unit}` : ""}`;
};

// more: its values that say nothing now, or are of a kind its page has already
function bluetooth(id: string, b: ShellyAdded, added: ShellyAdded[], status: Status, local: boolean): ReturnType<typeof remote> & { more: DeviceReport["more"] } {
  const more: DeviceReport["more"] = [], here = added.filter(s => kindOf(s) === "bthomesensor" && s.addr && bare(s.addr) === bare(b.addr!)), isButton = (s: ShellyAdded) => s.what === "button" || s.of === 58;
  const own = obj(status[b.key]), readings: Reading[] = [], controls: DeviceControl[] = [], valve = kindOf(b) === "blutrv";
  if (valve) {
    const target = num(own.target_C), now = num(own.current_C);
    if (local && b.key in status) controls.push({ type: "number", key: "trv:target", label: "Target temperature", value: target ?? null, min: 4, max: 30, step: 0.5, unit: "°C" });
    else if (target !== undefined) readings.push({ key: "target", label: "Target temperature", value: `${target} °C`, group: "sensor" });
    if (now !== undefined) readings.push({ key: "temperature", label: "Temperature", value: `${now} °C`, group: "sensor" });
    if (num(own.pos) !== undefined) readings.push({ key: "position", label: "Valve open", value: `${own.pos} %`, group: "sensor" });
  }
  const sensors = here.filter(s => !isButton(s));
  for (const s of sensors) {
    const value = obj(status[s.key]).value;
    const what = s.what ?? "value", same = sensors.filter(x => !x.name && x.what === s.what);
    const label = s.name ?? `${title(what)}${same.length > 1 ? ` ${same.indexOf(s) + 1}` : ""}`;
    if (valve || empty(value)) more.push({ label, value: empty(value) ? "—" : saidBy(s, value) });
    else readings.push({ key: s.key, label, value: saidBy(s, value), group: "sensor", track: typeof value === "boolean" });
  }
  const pressed = pressedAt(`ble:${bare(b.addr!)}`);
  if (pressed || here.some(isButton) || isBleButton(b.model)) readings.push({ key: "press", label: "Last press", value: pressed ?? NOT_PRESSED, group: "sensor", track: true });
  const errors = [own.errors].flat().filter((e): e is string => typeof e === "string");
  if (errors.length) readings.push({ key: "errors", label: "Problem", value: errors.map(title).join(", "), group: "sensor", track: true });
  if (num(own.battery) !== undefined && !readings.some(r => r.label === "Battery")) readings.push({ key: "battery", label: "Battery", value: `${own.battery} %`, group: "sensor" });
  if (num(own.rssi) !== undefined) readings.push({ key: "rssi", label: "Bluetooth signal", value: `${own.rssi} dBm`, group: "diagnostic" });
  const model = b.model ? shellyModel(b.model) : valve ? "Shelly BLU TRV" : undefined;
  return { id, name: b.name ?? model ?? "Bluetooth device", model, kind: valve ? "other" : readings.some(r => r.group === "sensor" && !/^(battery|press|errors)$/.test(r.key)) ? "sensor" : "remote", radio: "bluetooth", controls, readings, about: [["Bluetooth address", b.addr!], ...(text(own.fw_ver) ? [["Firmware", own.fw_ver] as [string, string]] : [])], more: [...more, ...heardRow(own.last_updated_ts ?? own.last_update_ts)] };
}

// Left out of an added device's report: ids, counters, and what its page says in words
const ADDED_NOISE = /^(id|uid|key|packet_id|rsv|last_updated?_ts|last_emitted|[a-z]+_rev)(\.|$)/;

// The Bluetooth addresses of what is added to a device
export const addressesOf = (added: ShellyAdded[]) => new Set(added.filter(a => a.addr).map(a => bare(a.addr!)));

// taken: this Bluetooth device is another one of the account already (the cloud lists it, or another Shelly near it was first)
export function addedDevices(d: ShellyLink, parent: Pick<Device, "name" | "online" | "via">, status: Status, added: ShellyAdded[], taken: (addr: string) => boolean, air: Record<string, AirKept> = {}): Device[] {
  const local = parent.via === "local" && parent.online, valves = new Set(added.filter(a => kindOf(a) === "blutrv" && a.addr).map(a => bare(a.addr!)));
  return added.flatMap((a): Device[] => {
    const kind = kindOf(a);
    const ir = kind === "irdevice", blue = !!a.addr && (kind === "blutrv" || (kind === "bthomedevice" && !valves.has(bare(a.addr))));
    if (!ir && (!blue || taken(bare(a.addr!)))) return [];
    const own = tracked(obj(status[a.key]), { ignore: ADDED_NOISE }), now = { ...status, ...(a.key in status ? { [a.key]: own.value } : {}) };
    const { about, more, ...x } = ir ? { ...remote(addedId(d, a), a, added, now, air[addedId(d, a)]), more: [] } : bluetooth(`ble-${bare(a.addr!)}`, a, added, now, local);
    const named = new Set([...x.readings, ...x.controls].map(r => r.label));
    const connection = ir ? `Infrared, sent by ${parent.name}` : `Bluetooth, heard by ${parent.name}`;
    return [{ ...x, online: local, through: { id: d.id, name: parent.name }, details: [
      ...(x.model ? [{ label: "Model", value: x.model }] : []), ...about.map(([label, value]) => ({ label, value })),
      { label: "Connection", value: local ? connection : `${connection}, which doesn't answer on the local network now` },
    ], report: { more: [...own.left().filter(r => !named.has(r.label)), ...more], missed: [] } }];
  });
}

// ── Commands ──

const gone = (err: unknown) => /not found|no handler|-105|invalid.*id/i.test(err instanceof Error ? err.message : "");

// An infrared remote and its codes
function remoteAt(d: ShellyLink, added: ShellyAdded[], deviceId: string) {
  const r = added.find(a => kindOf(a) === "irdevice" && addedId(d, a) === deviceId);
  return r && { r, codes: added.filter(a => kindOf(a) === "ircode" && a.of === idOf(r.key)) };
}

// What a key of an added device, or of a virtual component, is on the device's own API; null: nothing it has
function callOf(d: ShellyLink, added: ShellyAdded[], deviceId: string, key: string, value: unknown, sent: number[] = []): [string, Record<string, unknown>, ReturnType<typeof acNow>?] | null {
  if (key.startsWith("ir:")) {
    const c = remoteAt(d, added, deviceId)?.codes.find(a => codeKey(a) === key);
    return c ? ["IRCode.Emit", { id: idOf(c.key) }] : null;
  }
  if (isAcKey(key)) {
    const kinds = acOf(remoteAt(d, added, deviceId)?.codes.map(codeOf) ?? []), found = kinds && codeFor(kinds, acNow(kinds, sent), key, value);
    return found ? ["IRCode.Emit", { id: found.code.id }, found.now] : null;
  }
  if (key === "trv:target") {
    const b = added.find(a => kindOf(a) === "blutrv" && a.addr && `ble-${bare(a.addr)}` === deviceId), t = num(value);
    return b && t !== undefined && t >= 4 && t <= 30 ? ["BluTRV.Call", { id: idOf(b.key), method: "Trv.SetTarget", params: { id: 0, target_C: t } }] : null;
  }
  const a = deviceId === d.id && added.find(x => `set:${x.key}` === key && !x.fixed);
  if (!a) return null;
  const id = idOf(a.key), n = num(value);
  switch (kindOf(a)) {
    case "button": return ["Button.Trigger", { id, event: "single_push" }];
    case "boolean": return typeof value === "boolean" ? ["Boolean.Set", { id, value }] : null;
    case "enum": return a.options?.some(o => o.value === value) ? ["Enum.Set", { id, value }] : null;
    case "number": return n !== undefined && n >= (a.min ?? -Infinity) && n <= (a.max ?? Infinity) ? ["Number.Set", { id, value: n }] : null;
    default: return null;
  }
}

// ── Air conditioners told in their own protocol ──

const GAP = 40_000;                                       // the pause after a signal, as in Shelly's own example
function lineTo(integrationId: number, d: ShellyLink, deviceId: string): AirLine {
  return {
    key: deviceId, sender: d.id,
    kept: () => linkDataNow(integrationId).infrared?.[deviceId] ?? {},
    keep: async k => { const data = await linkData(integrationId); (data.infrared ??= {})[deviceId] = k; await saveLinkData(integrationId, data); },
    emit: ({ timings, freq }) => again(() => shellyRpc(d.ip!, "IR.EmitRaw", { timings: timings.map((t, n) => n === timings.length - 1 ? Math.max(t, -GAP) : t), freq }, 10_000)),
  };
}

function finishAll(integrationId: number, d: ShellyLink) {
  const { infrared = {}, shellyAdded } = linkDataNow(integrationId);
  for (const [id, k] of Object.entries(infrared)) {
    const at = k.going && remoteAt(d, shellyAdded?.[d.id] ?? [], id), use = at && setupFor(at.r, at.codes, k)?.use;
    if (use) finishAir(lineTo(integrationId, d, id), use).catch((err: unknown) => console.error(`[infrared] ${d.name}: ${err instanceof Error ? err.message : err}`));
  }
}

// The remote with this id, the Shelly it is on, and how it is told; null: no such remote
export async function airOf(integrationId: number, deviceId: string): Promise<{ d: ShellyLink; codes: ShellyAdded[]; line: AirLine; setup: AirSetup } | null> {
  const data = await linkData(integrationId);
  for (const d of data.shelly ?? []) {
    const at = remoteAt(d, data.shellyAdded?.[d.id] ?? [], deviceId), setup = at && setupFor(at.r, at.codes, data.infrared?.[deviceId]);
    if (at && setup) return { d, codes: at.codes, line: lineTo(integrationId, d, deviceId), setup };
  }
  return null;
}

// What a new state changes besides the key that was asked for: done here, not outside
type Expect = (key: string, value: boolean | string | number) => void;
function expectState(to: AirState, expect: Expect, but?: string) {
  const { on, ...rest } = to;
  for (const [k, x] of Object.entries({ power: on, ...rest })) if (x !== undefined && `ac:${k}` !== but) expect(`ac:${k}`, x);
}

async function airAction(at: NonNullable<Awaited<ReturnType<typeof airOf>>>, key: string, value: unknown, there: (d: ShellyLink) => Promise<boolean>, expect: Expect) {
  const { v } = versionOf(at.setup.use!)!;
  if (!at.d.ip || !await there(at.d)) throw new Error(`${at.d.name} doesn't answer on the local network, and this works only there`);
  // Looked at only now: what was asked while the Shelly was looked for counts
  const now = airNow(at.line.key, v, at.line.kept()), to = withAir(v, now, key, value);
  if (!to) throw new Error("It doesn't take that value");
  expectState(to, expect, key);
  await tellAir(at.line, at.setup.use!, to, key === acKey("power"));
}

// try: a version is sent "on, Cool 24°", and nothing else changes; use: it is told in that one from now on (STORED: its codes
// again); is: whether it is on really, when that isn't what is shown
export type AirChange = { do: "try" | "use"; version: string } | { do: "is"; on: boolean };
const triedAs = shared("infrared tried", () => new Map<string, AirState>());   // what a try left it on
export async function changeAir(integrationId: number, deviceId: string, what: AirChange, there: (d: ShellyLink) => Promise<boolean>, expect: Expect = () => {}): Promise<{ by: string; done: string }> {
  const at = await airOf(integrationId, deviceId);
  if (!at) throw new Error("It isn't there any more, or isn't an air conditioner's");
  const { d, line, setup } = at, by = d.id, kept = line.kept();
  if (what.do === "is") {
    const x = setup.use && versionOf(setup.use);
    if (!x) throw new Error("It works with its stored codes");
    expect("ac:power", what.on);
    await line.keep({ ...kept, state: { ...airNow(line.key, x.v, kept), on: what.on } });
    return { by, done: `Said to be ${what.on ? "on" : "off"}` };
  }
  if (what.do === "use" && what.version === STORED) { await line.keep({ ...kept, use: STORED }); return { by, done: "Works with its stored codes" }; }
  const x = versionOf(what.version), tried = `${deviceId} ${what.version}`;
  if (!x) throw new Error("There is no such protocol");
  if (what.do === "use") {
    const state = within(x.v, triedAs.get(tried) ?? kept.state ?? firstState(x.v));
    expectState(state, expect);
    await line.keep({ use: what.version, state });
    return { by, done: `Works with ${versionName(what.version)}` };
  }
  if (!d.ip || !await there(d)) throw new Error(`${d.name} doesn't answer on the local network, and this works only there`);
  const before = triedAs.get(tried);
  await tellAir({ ...line, kept: () => before ? { state: before } : {}, keep: async k => { if (k.state) triedAs.set(tried, k.state); } }, what.version, { ...firstState(x.v), on: true }, true);
  return { by, done: `Tried ${versionName(what.version)}` };
}

export const ADDED_KEY = /^(ir:|ac:|trv:target$|set:(boolean|number|enum|button):\d+$)/;

// there: the device at that address is still this one; expect: what else changes with it, which nobody has to be told. Answers the
// Shelly that did it
export async function addedAction(integrationId: number, deviceId: string, key: string, value: unknown, there: (d: ShellyLink) => Promise<boolean>, expect: (key: string, value: boolean | string | number) => void = () => {}): Promise<string> {
  const air = /^(ac|ir):/.test(key) ? await airOf(integrationId, deviceId) : null;
  if (air?.setup.use && isAcKey(key)) { await airAction(air, key, value, there, expect); return air.d.id; }
  const data = await linkData(integrationId);
  const able = (data.shelly ?? []).filter(d => callOf(d, data.shellyAdded?.[d.id] ?? [], deviceId, key, value));
  if (!able.length) throw new Error("It isn't there any more, or doesn't take that value");
  for (const d of able) {
    if (!d.ip || !await there(d)) continue;
    const send = async () => {
      const added = addedTo(integrationId, d), ac = isAcKey(key) && remoteAt(d, added, deviceId)?.r;
      // What it was told last, also by Shelly's own app: the rest of the state stays that
      const sent = ac ? sentTo(await shellyRpc(d.ip!, "IRDevice.GetStatus", { id: idOf(ac.key) }, 10_000)) : [];
      const call = callOf(d, added, deviceId, key, value, sent);
      if (!call) throw new Error("It isn't there any more");
      const [method, params, now] = call;
      if (now) for (const [k, v] of [["power", now.on], ["mode", now.mode], ["temp", now.temp], ["wind", now.wind], ["swing", now.swing]] as const) if (v !== undefined && acKey(k) !== key) expect(acKey(k), v);
      await shellyRpc(d.ip!, method, params, 10_000);
    };
    try { await send(); }
    catch (err) {
      // Added again under another number since it was read
      if (!gone(err) || !await readAdded(integrationId, d, {}, true)) throw new Error(`${d.name} refused it: ${err instanceof Error ? err.message : err}`);
      await send();
    }
    // One of its stored codes: what that one says is what it is on now
    const x = air?.setup.use && versionOf(air.setup.use), c = x && air!.codes.find(c => codeKey(c) === key);
    if (x && c) {
      const kept = air!.line.kept(), now = airNow(air!.line.key, x.v, kept), said = c.fits?.find(f => f.id === air!.setup.use)?.state, { power } = kindsOf([codeOf(c)])[0];
      const state = power ? { ...now, on: power === "toggle" ? !now.on : power === "on" } : said && { ...said, on: x.p.power === "toggle" || said.on };
      if (state) await air!.line.keep({ ...kept, state });
    }
    return d.id;
  }
  throw new Error(`${able[0].name} doesn't answer on the local network, and this works only there`);
}
