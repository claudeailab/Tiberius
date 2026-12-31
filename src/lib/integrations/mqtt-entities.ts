import { createHash } from "crypto";
import { formatCalendarDate, formatDateTime, formatTimeOfDay, parseCalendarDate, parseTimeOfDay } from "@/lib/datetime";
import { tracked } from "./coverage";
import { formatEnergy, formatPower, type Device, type DeviceControl, type DeviceKind, type Reading } from "./types";
import { partOf } from "./state";
import { clock, render, valueOf } from "./mqtt-template";

// What a device announced through MQTT discovery (home-assistant.io/integrations/mqtt: the format Zigbee2MQTT,
// ESPHome, OpenMQTTGateway, Frigate and most others use) becomes here: controls and readings from the messages on its
// topics, and for each control the messages it sends.

type Json = Record<string, unknown>;
export interface Entity { uid: string; component: string; config: Json }
export interface Message { text: string; at: number; retained: boolean }
export interface Topics { get: (topic: string) => Message | undefined; sent: (key: string) => unknown }
export interface Outgoing { topic: string; payload: string; retain: boolean; qos: 0 | 1 | 2 }

const str = (v: unknown) => typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : undefined;
const num = (v: unknown) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined; };
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const words = (s: string) => { const t = s.replace(/_/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const json = (text?: string | null): Json => { try { const v: unknown = JSON.parse(text ?? ""); return isObject(v) ? v : {}; } catch { return {}; } };
const nothing = (v?: string | null) => v === undefined || v === null || /^(|none|null|unknown|unavailable|undefined|nan)$/i.test(v);
const texts = (v: unknown) => Array.isArray(v) ? v.map(str).filter((x): x is string => !!x) : [];
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// The device an entity belongs to; one without a device is its own
export const deviceIdOf = (e: Entity) => {
  const d = aboutOf(e), ids = d.identifiers, first = Array.isArray(ids) ? ids[0] : ids;
  const id = str(first) ?? (Array.isArray(d.connections) ? texts((d.connections as unknown[][]).flat()).join("_") : undefined) ?? e.uid;
  return createHash("sha1").update(id).digest("hex").slice(0, 12);
};
const aboutOf = (e: Entity): Json => isObject(e.config.device) ? e.config.device : {};
export const identifiersOf = (e: Entity) => [aboutOf(e).identifiers].flat().map(str).filter((x): x is string => !!x);
export const viaOf = (e: Entity) => str(aboutOf(e).via_device);
const shortOf = (e: Entity) => createHash("sha1").update(e.uid).digest("hex").slice(0, 8);

// Every topic an entity says something on
export function topicsOf(e: Entity): string[] {
  const own = Object.entries(e.config).filter(([k]) => /topic$/.test(k) && !/command_topic$|^set_|^send_|^(url|image)_topic$/.test(k)).map(([, v]) => str(v));
  const available = Array.isArray(e.config.availability) ? e.config.availability.filter(isObject).map(a => str(a.topic)) : [];
  return [...own, ...available].filter((t): t is string => !!t);
}

// undefined: the entity says nothing about it
function available(e: Entity, t: Topics): boolean | undefined {
  const c = e.config;
  const list = Array.isArray(c.availability) ? c.availability.filter(isObject)
    : c.availability_topic ? [{ topic: c.availability_topic, value_template: c.availability_template, payload_available: c.payload_available, payload_not_available: c.payload_not_available }] : [];
  if (!list.length) return undefined;
  const said = list.map(a => {
    const m = t.get(str(a.topic) ?? "");
    const v = m && valueOf(a.value_template, m.text);
    return { at: m?.at ?? 0, on: v === (str(a.payload_available) ?? "online") };
  });
  if (c.availability_mode === "all") return said.every(x => x.on);
  if (c.availability_mode === "any") return said.some(x => x.on);
  return said.reduce((a, b) => b.at >= a.at ? b : a).on;   // the latest word counts
}

// ── Colours: whatever a lamp takes, it is a hue and a saturation here ──
export function hsToRgb(h: number, s: number): number[] {
  const f = (n: number) => { const k = (n + h / 60) % 6; return Math.round(255 * (1 - s / 100 * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return [f(5), f(3), f(1)];
}
export function rgbToHs([r, g, b]: number[]): number[] {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round(h * 60) % 360, max ? Math.round(d / max * 100) : 0];
}
export function rgbToXy(rgb: number[]): number[] {
  const [r, g, b] = rgb.map(v => { const x = v / 255; return x > 0.04045 ? ((x + 0.055) / 1.055) ** 2.4 : x / 12.92; });
  const X = r * 0.4124 + g * 0.3576 + b * 0.1805, Y = r * 0.2126 + g * 0.7152 + b * 0.0722, Z = r * 0.0193 + g * 0.1192 + b * 0.9505, sum = X + Y + Z;
  return sum ? [Math.round(X / sum * 1e4) / 1e4, Math.round(Y / sum * 1e4) / 1e4] : [0.3127, 0.329];
}
export function xyToRgb(x: number, y: number): number[] {
  const X = x / (y || 1e-6), Z = (1 - x - y) / (y || 1e-6);
  const raw = [X * 3.2406 - 1.5372 - Z * 0.4986, -X * 0.9689 + 1.8758 + Z * 0.0415, X * 0.0557 - 0.204 + Z * 1.057].map(v => Math.max(0, v)), top = Math.max(...raw, 1e-6);
  return raw.map(v => { const l = v / top; return Math.round(255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)); });
}
function hueOf(c: Json): number[] | null {
  const a = (...k: string[]) => { const v = k.map(x => num(c[x])); return v.every(x => x !== undefined) ? v as number[] : null; };
  const hs = a("h", "s") ?? a("hue", "saturation"), xy = a("x", "y"), rgb = a("r", "g", "b");
  return hs?.map(Math.round) ?? (rgb ? rgbToHs(rgb) : xy ? rgbToHs(xyToRgb(xy[0], xy[1])) : null);
}

// What a yes or no says, by what it is about: [yes, no]; loud: yes asks for attention
export const STATES: Record<string, [string, string, loud?: boolean]> = {
  door: ["Open", "Closed", true], garage_door: ["Open", "Closed", true], opening: ["Open", "Closed", true], window: ["Open", "Closed", true],
  motion: ["Detected", "Clear", true], occupancy: ["Detected", "Clear", true], presence: ["Detected", "Clear", true], moving: ["Detected", "Clear", true], vibration: ["Detected", "Clear", true], sound: ["Detected", "Clear", true],
  smoke: ["Detected", "Clear", true], gas: ["Detected", "Clear", true], carbon_monoxide: ["Detected", "Clear", true], moisture: ["Detected", "Clear", true], tamper: ["Detected", "Clear", true], safety: ["Detected", "Clear", true],
  battery: ["Low", "Normal"], battery_charging: ["Charging", "Not charging"], cold: ["Cold", "Normal"], heat: ["Hot", "Normal"], light: ["Light", "Dark"], lock: ["Unlocked", "Locked"],
  connectivity: ["Connected", "Not connected"], plug: ["Plugged in", "Unplugged"], problem: ["Problem", "OK"], update: ["Available", "Up to date"], running: ["Running", "Not running"], power: ["On", "Off"],
};
export const LABELS: Record<string, string> = { moisture: "Leak", carbon_monoxide: "Carbon monoxide", signal_strength: "Signal", pm25: "PM2.5", pm10: "PM10", pm1: "PM1", volatile_organic_compounds: "Volatile compounds", aqi: "Air quality index" };

// A text by such a name is never shown: only that there is one
export const SECRET = /pass(word|wd|phrase|code)|secret|token|api.?key|(encryption|network).?key/i;
// "2026-12-28", "07:30:00" or a moment, as the settings have them; the text itself when it is none of these
function dated(v: string): string {
  const day = parseCalendarDate(v, "YYYY-MM-DD"), time = /^\d{1,2}:\d\d(:\d\d)?$/.test(v) ? parseTimeOfDay(v.split(":").slice(0, 2).join(":")) : null;
  if (day) return formatCalendarDate(day, clock.prefs);
  if (time !== null) return formatTimeOfDay(time, clock.prefs);
  const at = /^\d{4}-\d\d-\d\d[T ]\d/.test(v) ? Date.parse(v) : NaN;
  return Number.isNaN(at) ? v : formatDateTime(new Date(at), clock.prefs);
}

// The names an entity goes by: without the device's own in front of it
function labelOf(e: Entity, deviceName: string, otherwise: string) {
  const name = str(e.config.name)?.trim(), kind = str(e.config.device_class);
  if (!name || name.toLowerCase() === deviceName.toLowerCase()) return kind && e.component !== "switch" ? LABELS[kind] ?? words(kind) : otherwise;
  const short = name.toLowerCase().startsWith(`${deviceName.toLowerCase()} `) ? name.slice(deviceName.length + 1).trim() : name;
  return words(short || name);
}

// The messages of a button press, an event: told once, then "Not pressed" again. Kept ones are old news
const MOMENT = 2000;
const recent = (m?: Message, ms = MOMENT) => !!m && !m.retained && Date.now() - m.at < ms;

type Send = (value: unknown) => Outgoing[];
interface Built { controls: DeviceControl[]; readings: Reading[]; sends: Map<string, Send>; more: { label: string; value: string }[]; missed: { what: string; why: string }[]; kinds: DeviceKind[]; heard: Set<string>; power?: number; energy?: number }

function build(e: Entity, name: string, t: Topics, b: Built) {
  const c = e.config, id = shortOf(e), component = e.component;
  const category = str(c.entity_category), aside = category === "config" || category === "diagnostic";
  const key = (what: string) => `${what}:${id}`;
  const read = (topic: unknown, template: unknown): string | undefined => {
    const m = t.get(str(topic) ?? ""), late = num(c.expire_after);
    b.heard.add(str(topic) ?? "");
    if (!m || (late && Date.now() - m.at > late * 1000)) return undefined;
    const v = valueOf(template, m.text);
    if (v === null) unread ??= "What it sends doesn't fit its template, or has no value for this";
    return nothing(v) ? undefined : v!;
  };
  let unread: string | undefined;
  const none = (topic: unknown) => {
    const m = t.get(str(topic) ?? ""), late = num(c.expire_after);
    b.missed.push({ what: label(words(component)), why: unread ?? (!m ? "It hasn't said this yet" : late && Date.now() - m.at > late * 1000 ? "It hasn't said this for a while" : "It says it has no value") });
    unread = undefined;
  };
  const out = (topic: unknown, payload: string): Outgoing[] => {
    const to = str(topic);
    if (!to) throw new Error("Unsupported action");
    return [{ topic: to, payload, retain: c.retain === true, qos: ([0, 1, 2].includes(Number(c.qos)) ? Number(c.qos) : 0) as 0 }];
  };
  const command = (topic: unknown, template: unknown, value: unknown) => {
    if (typeof template !== "string" || !template) return out(topic, String(value));
    const text = render(template, { value });
    if (text === null) throw new Error("The device's command template couldn't be read");
    return out(topic, text);
  };
  const say = (key: string, label: string, value: string, extra: Partial<Reading> = {}) => b.readings.push({ key, label, value, group: category === "diagnostic" ? "diagnostic" : "sensor", ...extra });
  const control = (x: DeviceControl, send: Send) => { b.controls.push(x); b.sends.set(x.key, send); };
  // Without a state topic, what was last set here stands
  const on = (topic: unknown, template: unknown, yes: string, k: string) => topic ? read(topic, template) === yes : t.sent(k) === true;
  const button = (k: string, label: string, send: () => Outgoing[]) => control({ type: "button", key: k, label }, send);
  const select = (k: string, label: string, value: string | undefined, options: string[], send: (v: string) => Outgoing[]) => {
    if (options.length) control({ type: "select", key: k, label, value: value ?? str(t.sent(k)) ?? "", options: (value && !options.includes(value) ? [...options, value] : options).map(v => ({ value: v, label: words(v) })) }, v => {
      if (!options.includes(String(v))) throw new Error("Unsupported action");
      return send(String(v));
    });
  };
  const slider = (k: string, label: string, value: number | undefined, min: number, max: number, step: number, unit: string | undefined, send: (v: number) => Outgoing[]) => {
    const scale = Math.min(4, Math.max(0, ...[step, min].map(v => (String(v).split(".")[1] ?? "").length))), f = 10 ** scale, now = value ?? num(t.sent(k));
    control({ type: "number", key: k, label, value: now === undefined ? null : Math.round(now * f), min: Math.round(min * f), max: Math.round(max * f), step: Math.max(1, Math.round(step * f)), ...(unit ? { unit } : {}), ...(scale ? { scale } : {}) }, v => {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("Unsupported action");
      return send(clamp(v / f, min, max));
    });
  };
  const flip = (k: string, label: string, isOn: boolean, send: (on: boolean) => Outgoing[]) => control({ type: "switch", key: k, label, on: isOn, ...(aside ? {} : partOf(component, label, c.device_class === "outlet")) }, v => { if (typeof v !== "boolean") throw new Error("Unsupported action"); return send(v); });
  const label = (otherwise: string) => labelOf(e, name, otherwise);
  const kind = (k: DeviceKind) => { if (!aside) b.kinds.push(k); };

  if (c.enabled_by_default === false) {   // the device's maker keeps it out of sight: on the device's page only (what its other topics say: leftOf)
    const v = read(c.state_topic, c.value_template);
    if (v !== undefined && v.length < 200) b.more.push({ label: label(words(component)), value: `${v}${str(c.unit_of_measurement) ? ` ${str(c.unit_of_measurement)}` : ""}` });
    return;
  }

  parts();
  if (unread) b.missed.push({ what: label(words(component)), why: unread });
  return;

  function parts() { switch (component) {
    case "sensor": {
      kind("sensor");
      const v = read(c.state_topic, c.value_template), unit = str(c.unit_of_measurement), about = str(c.device_class), n = num(v), digits = num(c.suggested_display_precision);
      if (v === undefined) return none(c.state_topic);
      const k = key(/^battery$/.test(about ?? "") ? "battery" : "sensor");
      if (about === "power" && n !== undefined && /^k?W$/.test(unit ?? "")) {
        const w = unit === "kW" ? n * 1000 : n;
        if (!aside) b.power = (b.power ?? 0) + w;
        return say(k, label("Power"), formatPower(w));
      }
      if (about === "energy" && n !== undefined && /^[kM]?Wh$/.test(unit ?? "")) {
        const wh = n * ({ Wh: 1, kWh: 1000, MWh: 1e6 }[unit!] ?? 1);
        if (!aside && b.energy === undefined) b.energy = wh;
        return say(k, label("Energy"), formatEnergy(wh));
      }
      if (n !== undefined && (unit || c.state_class)) return say(k, label("Value"), `${Math.round(n * 10 ** (digits ?? 2)) / 10 ** (digits ?? 2)}${unit ? ` ${unit}` : ""}`);
      if (about === "timestamp" || about === "date") return say(k, label("State"), dated(v));
      // A time or a long text is no state to keep a history of
      return say(k, label("State"), v.length > 200 ? `${v.slice(0, 200)}…` : words(v), v.length > 60 || n !== undefined ? {} : { track: !aside, quiet: true, ...(texts(c.options).length ? { words: texts(c.options).map(words) } : {}) });
    }
    case "binary_sensor": {
      kind("sensor");
      const v = read(c.state_topic, c.value_template), about = str(c.device_class) ?? "", [yes, no, loud] = STATES[about] ?? ["On", "Off"], off = num(c.off_delay), m = t.get(str(c.state_topic) ?? "");
      if (v === undefined) return none(c.state_topic);
      const isOn = v === (str(c.payload_on) ?? "ON") && !(off && !recent(m, off * 1000));
      return say(key(about && STATES[about] ? about : "state"), label("State"), isOn ? yes : no, { track: true, words: [yes, no], ...(loud ? {} : { quiet: true }) });
    }
    case "switch": case "siren": {
      const k = aside ? `set:${key("switch")}` : key("switch"), siren = component === "siren";
      kind(c.device_class === "outlet" ? "plug" : "switch");
      const payload = (v: boolean) => str(v ? c.payload_on : c.payload_off) ?? (v ? "ON" : "OFF");
      let isOn = on(c.state_topic, c.value_template ?? c.state_value_template, str(c.state_on) ?? payload(true), k);
      if (siren && c.state_topic && !isOn) isOn = json(read(c.state_topic, c.state_value_template)).state === payload(true);
      return flip(k, label(siren ? "Siren" : "Power"), isOn, v => siren && !c.command_template ? out(c.command_topic, JSON.stringify({ state: payload(v) })) : command(c.command_topic, c.command_template, payload(v)));
    }
    case "light": return light();
    case "button": case "scene": {
      kind("remote");
      const payload = str(component === "scene" ? c.payload_on : c.payload_press) ?? (component === "scene" ? "ON" : "PRESS"), about = str(c.device_class);
      return button(aside || about ? `sys:${key("button")}` : key("button"), label(about ? words(about) : "Press"), () => command(c.command_topic, c.command_template, payload));
    }
    case "select": kind("other"); return select(key("select"), label("Option"), read(c.state_topic, c.value_template), texts(c.options), v => command(c.command_topic, c.command_template, v));
    case "number": {
      kind("other");
      return slider(key("number"), label("Value"), num(read(c.state_topic, c.value_template)), num(c.min) ?? 1, num(c.max) ?? 100, num(c.step) ?? 1, str(c.unit_of_measurement), v => command(c.command_topic, c.command_template, v));
    }
    case "cover": {
      kind("cover");
      const state = read(c.state_topic, c.value_template), many = (n: string) => label("") ? `${label("")}: ${n.toLowerCase()}` : n;
      if (c.command_topic) for (const [what, given, usual] of [["open", c.payload_open, "OPEN"], ["stop", c.payload_stop, "STOP"], ["close", c.payload_close, "CLOSE"]] as const) if (given !== null) button(`cover:${id}:${what}`, many(words(what)), () => out(c.command_topic, str(given) ?? usual));
      const open = num(c.position_open) ?? 100, closed = num(c.position_closed) ?? 0;
      const at = num(read(c.position_topic, c.position_template)), part = at === undefined ? undefined : clamp(Math.round((at - closed) / ((open - closed) || 1) * 100), 0, 100);
      if (c.set_position_topic) slider(`cover:${id}:position`, many("Position"), part, 0, 100, 1, "%", v => command(c.set_position_topic, c.set_position_template, Math.round(closed + v / 100 * (open - closed))));
      if (c.tilt_command_topic) {
        const min = num(c.tilt_min) ?? 0, max = num(c.tilt_max) ?? 100;
        slider(`cover:${id}:slat`, many("Slat position"), num(read(c.tilt_status_topic, c.tilt_status_template)), min, max, 1, max === 100 ? "%" : undefined, v => command(c.tilt_command_topic, c.tilt_command_template, Math.round(v)));
      }
      const shown = state === undefined ? part === undefined ? undefined : part === 0 ? "Closed" : part === 100 ? "Open" : "Partly open"
        : state === (str(c.state_open) ?? "open") ? part !== undefined && part < 100 ? "Partly open" : "Open" : state === (str(c.state_closed) ?? "closed") ? "Closed" : state === (str(c.state_opening) ?? "opening") ? "Opening" : state === (str(c.state_closing) ?? "closing") ? "Closing" : part === 0 ? "Closed" : part === undefined ? words(state) : "Partly open";
      if (shown) say(key(/garage|door|gate/.test(str(c.device_class) ?? "") ? "door" : "cover"), many("State"), shown, { track: true, words: ["Open", "Closed", "Partly open", "Opening", "Closing"], ...(/garage|door|gate/.test(str(c.device_class) ?? "") ? {} : { quiet: true }) });
      return;
    }
    case "valve": {
      kind("other");
      const state = read(c.state_topic, c.value_template);
      if (str(c.payload_stop)) button(key("stop"), "Stop", () => command(c.command_topic, c.command_template, str(c.payload_stop)));
      if (c.reports_position === true) {
        const doing = str(json(state).state);
        if (doing) say(key("valve"), label("Valve"), words(doing), { track: true, quiet: true, words: ["Open", "Closed", "Opening", "Closing"] });
        return slider(key("position"), label("Valve"), num(json(state).position ?? state), 0, 100, 1, "%", v => command(c.command_topic, c.command_template, Math.round(v)));
      }
      if (c.payload_open !== null) button(key("open"), "Open", () => command(c.command_topic, c.command_template, str(c.payload_open) ?? "OPEN"));
      if (c.payload_close !== null) button(key("close"), "Close", () => command(c.command_topic, c.command_template, str(c.payload_close) ?? "CLOSE"));
      if (state) say(key("valve"), label("Valve"), words(String(json(state).state ?? state)), { track: true, quiet: true, words: ["Open", "Closed", "Opening", "Closing"] });
      return;
    }
    case "lock": {
      kind("other");
      const v = read(c.state_topic, c.value_template), is = (given: unknown, usual: string) => v === (str(given) ?? usual);
      button(key("lock"), "Lock", () => command(c.command_topic, c.command_template, str(c.payload_lock) ?? "LOCK"));
      button(key("unlock"), "Unlock", () => command(c.command_topic, c.command_template, str(c.payload_unlock) ?? "UNLOCK"));
      if (v) say(key("lock_state"), label("Lock"), is(c.state_locked, "LOCKED") ? "Locked" : is(c.state_unlocked, "UNLOCKED") ? "Unlocked" : is(c.state_jammed, "JAMMED") ? "Jammed" : words(v.toLowerCase()), { track: true, words: ["Locked", "Unlocked", "Locking", "Unlocking", "Jammed"] });
      return;
    }
    case "fan": case "humidifier": {
      kind("other");
      const yes = str(c.payload_on) ?? "ON", fan = component === "fan";
      flip(key("switch"), label("Power"), on(c.state_topic, c.state_value_template, yes, key("switch")), v => command(c.command_topic, c.command_template, v ? yes : str(c.payload_off) ?? "OFF"));
      if (c.percentage_command_topic) {
        const min = num(c.speed_range_min) ?? 1, max = num(c.speed_range_max) ?? 100, now = num(read(c.percentage_state_topic, c.percentage_value_template));
        slider(key("percentage"), "Speed", now === undefined ? undefined : clamp(Math.round((now - min + 1) / (max - min + 1) * 100), 0, 100), 0, 100, 1, "%", v => command(c.percentage_command_topic, c.percentage_command_template, v ? Math.ceil(v / 100 * (max - min + 1)) + min - 1 : 0));
      }
      if (c.oscillation_command_topic) flip(`set:${key("oscillation")}`, "Oscillation", read(c.oscillation_state_topic, c.oscillation_value_template) === (str(c.payload_oscillation_on) ?? "oscillate_on"), v => command(c.oscillation_command_topic, c.oscillation_command_template, v ? str(c.payload_oscillation_on) ?? "oscillate_on" : str(c.payload_oscillation_off) ?? "oscillate_off"));
      if (c.direction_command_topic) select(key("direction"), "Direction", read(c.direction_state_topic, c.direction_value_template), ["forward", "reverse"], v => command(c.direction_command_topic, c.direction_command_template, v));
      const doing = fan ? undefined : read(c.action_topic, c.action_template);
      if (doing) say(key("action"), "Now", words(doing), { track: true, quiet: true, words: ["Off", "Humidifying", "Drying", "Idle"] });
      if (c.target_humidity_command_topic) slider(key("target"), "Target humidity", num(read(c.target_humidity_state_topic, c.target_humidity_state_template)), num(c.min_humidity) ?? 0, num(c.max_humidity) ?? 100, 1, "%", v => command(c.target_humidity_command_topic, c.target_humidity_command_template, v));
      const humidity = num(read(c.current_humidity_topic, c.current_humidity_template));
      if (humidity !== undefined) say(key("humidity"), "Humidity", `${humidity} %`);
      return fan ? select(key("preset"), "Mode", read(c.preset_mode_state_topic, c.preset_mode_value_template), texts(c.preset_modes), v => command(c.preset_mode_command_topic, c.preset_mode_command_template, v))
        : select(key("mode"), "Mode", read(c.mode_state_topic, c.mode_state_template), texts(c.modes), v => command(c.mode_command_topic, c.mode_command_template, v));
    }
    case "climate": case "water_heater": {
      kind("other");
      const unit = c.temperature_unit === "F" ? "°F" : "°C", f = unit === "°F", step = num(c.temp_step) ?? 1, min = num(c.min_temp) ?? (f ? 45 : 7), max = num(c.max_temp) ?? (f ? 95 : 35);
      const now = num(read(c.current_temperature_topic, c.current_temperature_template)), humidity = num(read(c.current_humidity_topic, c.current_humidity_template));
      if (now !== undefined) say(key("temperature"), "Temperature", `${now} ${unit}`);
      if (humidity !== undefined) say(key("humidity"), "Humidity", `${humidity} %`);
      const action = read(c.action_topic, c.action_template);
      if (action) say(key("action"), "Now", words(action), { track: true, quiet: true, words: ["Off", "Heating", "Cooling", "Drying", "Idle", "Fan"] });
      for (const [what, name] of [["temperature", "Set to"], ["temperature_low", "Heat to"], ["temperature_high", "Cool to"]]) {
        if (c[`${what}_command_topic`]) slider(key(`setpoint_${what}`), name, num(read(c[`${what}_state_topic`], c[`${what}_state_template`])), min, max, step, unit, v => command(c[`${what}_command_topic`], c[`${what}_command_template`], v));
        else { const at = num(read(c[`${what}_state_topic`], c[`${what}_state_template`])); if (at !== undefined) say(key(`setpoint_${what}`), name, `${at} ${unit}`); }
      }
      const mode = c.mode_command_topic ? undefined : read(c.mode_state_topic, c.mode_state_template);
      if (mode) say(key("mode"), "Mode", words(mode), { track: true, quiet: true });
      if (c.mode_command_topic) select(key("mode"), "Mode", read(c.mode_state_topic, c.mode_state_template), texts(c.modes).length ? texts(c.modes) : ["auto", "off", "cool", "heat", "dry", "fan_only"], v => command(c.mode_command_topic, c.mode_command_template, v));
      for (const [what, name, options] of [["fan_mode", "Fan", c.fan_modes ?? ["auto", "low", "medium", "high"]], ["swing_mode", "Swing", c.swing_modes ?? ["on", "off"]], ["swing_horizontal_mode", "Swing sideways", c.swing_horizontal_modes ?? ["on", "off"]], ["preset_mode", "Preset", c.preset_modes]] as const) {
        if (c[`${what}_command_topic`]) select(key(what), name, read(c[`${what}_state_topic`], c[`${what}_state_template`] ?? c[`${what}_value_template`]), texts(options), v => command(c[`${what}_command_topic`], c[`${what}_command_template`], v));
      }
      return;
    }
    case "vacuum": case "lawn_mower": {
      const mower = component === "lawn_mower", state = mower ? {} : json(t.get(str(c.state_topic) ?? "")?.text), features = texts(c.supported_features);
      kind(mower ? "other" : "vacuum");
      const activity = mower ? read(c.activity_state_topic, c.activity_value_template) : str(state.state);
      if (activity) say(key("activity"), "State", words(activity), { track: true, quiet: true, words: mower ? ["Mowing", "Paused", "Docked", "Error"] : ["Cleaning", "Returning", "Docked", "Paused", "Idle", "Error"] });
      if (num(state.battery_level) !== undefined) say(key("battery"), "Battery", `${num(state.battery_level)} %`);
      if (mower) { for (const [what, name] of [["start_mowing", "Start"], ["pause", "Pause"], ["dock", "Dock"]]) if (c[`${what}_command_topic`]) button(key(what), name, () => command(c[`${what}_command_topic`], c[`${what}_command_template`], what)); return; }
      for (const [what, name, given] of [["start", "Start", c.payload_start], ["pause", "Pause", c.payload_pause], ["stop", "Stop", c.payload_stop], ["return_to_base", "Dock", c.payload_return_to_base], ["return_home", "Dock", c.payload_return_to_base], ["locate", "Find it", c.payload_locate], ["clean_spot", "Clean spot", c.payload_clean_spot]] as const) {
        if (features.includes(what) || (!features.length && ["start", "stop", "return_to_base", "clean_spot"].includes(what))) button(key(what), name, () => out(c.command_topic, str(given) ?? (what === "return_home" ? "return_to_base" : what)));
      }
      if (c.set_fan_speed_topic) select(key("suction"), "Suction", str(state.fan_speed), texts(c.fan_speed_list), v => out(c.set_fan_speed_topic, v));
      else if (str(state.fan_speed)) say(key("suction"), "Suction", words(str(state.fan_speed)!));
      return;
    }
    case "update": {
      const text = read(c.state_topic, c.value_template), s = json(text), installed = str(s.installed_version) ?? (Object.keys(s).length ? undefined : text), latest = read(c.latest_version_topic, c.latest_version_template) ?? str(s.latest_version);
      if (!installed && !latest) return none(c.state_topic);
      const more = !!latest && latest !== installed, busy = s.in_progress === true || num(s.update_percentage) !== undefined;
      say(key("update"), label("Firmware"), busy ? "Updating…" : more ? `Update available: ${latest}` : "Up to date", { group: "diagnostic", track: true, ...(busy ? { progress: num(s.update_percentage) } : {}) });
      if (installed) say(key("version"), `${label("Firmware")} version`, installed, { group: "diagnostic" });
      for (const [what, v] of [["title", str(s.title) ?? str(c.title)], ["notes", str(s.release_summary) ?? str(c.release_summary)], ["address", str(s.release_url) ?? str(c.release_url)]] as const) if (v) b.more.push({ label: `${label("Firmware")}: ${what}`, value: v.slice(0, 200) });
      if (more && !busy && c.command_topic && c.payload_install) button(`sys:${key("update")}`, "Update firmware", () => out(c.command_topic, str(c.payload_install)!));
      return;
    }
    case "event": case "device_automation": {
      kind("remote");
      const m = t.get(str(c.state_topic ?? c.topic) ?? ""), v = m && valueOf(c.value_template, m.text), event = component === "event";
      const press = event ? "" : [str(c.subtype), str(c.type)?.replace(/^(button|remote_button|action)(_|$)/, "")].filter(Boolean).join(" ");
      const what = event ? str(json(v).event_type) : c.payload === undefined || v === str(c.payload) ? press : undefined;
      // Every press a remote can tell is one state: "Button", with which one and how
      const k = event ? key("event") : "button", known = b.readings.find(r => r.key === k), pressed = recent(m) && what ? words(what) : undefined;
      const rest = event && str(c.device_class) === "motion" ? "None" : "Not pressed", can = event ? texts(c.event_types).map(words) : press ? [words(press)] : [];
      if (known) { known.words = [...new Set([...can, ...known.words ?? []])]; if (pressed) known.value = pressed; return; }
      return say(k, event ? label("Event") : "Button", pressed ?? rest, { track: true, quiet: true, words: [...can, rest] });
    }
    case "device_tracker": {
      const v = read(c.state_topic, c.value_template);
      if (v) say(key("tracker"), label("Presence"), v === (str(c.payload_home) ?? "home") ? "Home" : v === (str(c.payload_not_home) ?? "not_home") ? "Away" : words(v), { track: true, quiet: true, words: ["Home", "Away"] });
      return;
    }
    case "alarm_control_panel": {
      kind("other");
      const v = read(c.state_topic, c.value_template);
      if (v) say(key("alarm"), label("Alarm"), words(v), { track: true, words: ["disarmed", "armed_home", "armed_away", "armed_night", "arming", "pending", "triggered"].map(words) });
      if (c.code) b.missed.push({ what: label("Alarm"), why: "It takes a code, which Tiberius doesn't send" });
      else for (const [what, name, given, usual] of [["arm_home", "Arm (home)", c.payload_arm_home, "ARM_HOME"], ["arm_away", "Arm (away)", c.payload_arm_away, "ARM_AWAY"], ["arm_night", "Arm (night)", c.payload_arm_night, "ARM_NIGHT"], ["disarm", "Disarm", c.payload_disarm, "DISARM"]] as const) button(key(what), name, () => out(c.command_topic, str(given) ?? usual));
      return;
    }
    case "text": {
      const v = read(c.state_topic, c.value_template);
      if (v !== undefined) say(key("text"), label("Text"), c.mode === "password" || SECRET.test(str(c.name) ?? "") ? "Set" : v.slice(0, 200));
      return;
    }
    case "date": case "time": case "datetime": {
      const v = read(c.state_topic, c.value_template);
      return v === undefined ? none(c.state_topic) : say(key(component), label(words(component)), dated(v));
    }
    default:
      b.missed.push({ what: label(words(component)), why: /^(camera|image)$/.test(component) ? "Tiberius doesn't show pictures from MQTT yet" : `Tiberius has no use for "${component.replace(/_/g, " ")}" yet` });
  } }

  // A light speaks JSON on one topic, a topic per property, or its own template
  function light() {
    kind("light");
    const schema = str(c.schema) ?? "basic", k = key("light"), isJson = schema === "json", template = schema === "template";
    const state = isJson ? json(t.get(str(c.state_topic) ?? "")?.text) : {}, color = isObject(state.color) ? state.color : {};
    const yes = str(c.payload_on) ?? "ON", no = str(c.payload_off) ?? "OFF";
    const isOn = !c.state_topic ? t.sent(k) === true : isJson ? state.state === "ON" : template ? read(c.state_topic, c.state_template) === "on" : on(c.state_topic, c.state_value_template ?? c.value_template, yes, k);
    const merged = (more: Json) => out(c.command_topic, JSON.stringify({ state: "ON", ...more }));
    const templated = (more: Json) => { const text = render(str(c.command_on_template) ?? "", { state: "on", ...more }); if (!text) throw new Error("The light's command template couldn't be read"); return out(c.command_topic, text); };
    flip(k, label("Light"), isOn, v => isJson ? out(c.command_topic, JSON.stringify({ state: v ? "ON" : "OFF" })) : template ? v ? templated({}) : out(c.command_topic, render(str(c.command_off_template) ?? "", { state: "off" }) ?? "off") : c.on_command_type === "brightness" && v ? out(c.brightness_command_topic, "255") : out(c.command_topic, v ? yes : no));

    const modes = texts(c.supported_color_modes), scale = num(c.brightness_scale) ?? 255;
    const bright = isJson ? num(state.brightness) : template ? num(read(c.state_topic, c.brightness_template)) : num(read(c.brightness_state_topic, c.brightness_value_template)), full = template ? 255 : scale;
    if (isJson ? c.brightness === true || modes.some(m => m !== "onoff") : template ? c.brightness_template : c.brightness_command_topic) {
      slider(key("brightness"), "Brightness", bright === undefined ? undefined : clamp(Math.round(bright / full * 100), 1, 100), 1, 100, 1, "%", v => {
        const level = Math.max(1, Math.round(v / 100 * full));
        return isJson ? merged({ brightness: level }) : template ? templated({ brightness: level }) : command(c.brightness_command_topic, c.brightness_command_template, level);
      });
    }
    const inKelvin = c.color_temp_kelvin === true;
    if (isJson ? modes.includes("color_temp") || c.color_temp === true : template ? c.color_temp_template : c.color_temp_command_topic) {
      const min = num(c.min_kelvin) ?? Math.ceil(1e6 / (num(c.max_mireds) ?? 500) / 50) * 50, max = num(c.max_kelvin) ?? Math.floor(1e6 / (num(c.min_mireds) ?? 153) / 50) * 50;
      const v = isJson ? num(state.color_temp) : template ? num(read(c.state_topic, c.color_temp_template)) : num(read(c.color_temp_state_topic, c.color_temp_value_template));
      slider(key("color_temperature"), "Color temperature", v ? clamp(Math.round((inKelvin ? v : 1e6 / v) / 50) * 50, min, max) : undefined, min, max, 50, "K", kelvin => {
        const send = inKelvin ? Math.round(kelvin) : Math.round(1e6 / kelvin);
        return isJson ? merged({ color_temp: send }) : template ? templated({ color_temp: send }) : command(c.color_temp_command_topic, c.color_temp_command_template, send);
      });
    }
    const topics = (["hs", "rgb", "xy"] as const).find(x => c[`${x}_command_topic`]);
    const how = isJson ? (["hs", "rgb", "xy"] as const).find(x => modes.includes(x) || c[x] === true) ?? (modes.some(m => /^rgbw/.test(m)) ? "rgb" : undefined) : template ? undefined : topics;
    if (how) {
      const parts = read(c[`${how}_state_topic`], c[`${how}_value_template`])?.split(",").map(Number);
      const named = parts ? how === "hs" ? { h: parts[0], s: parts[1] } : how === "rgb" ? { r: parts[0], g: parts[1], b: parts[2] } : { x: parts[0], y: parts[1] } : {};
      const [hue = undefined, saturation = undefined] = hueOf(isJson ? color : named) ?? [];
      const paint = (h: number, s: number) => {
        const rgb = hsToRgb(h, s), xy = rgbToXy(rgb);
        if (isJson) return merged({ color: how === "hs" ? { h, s } : how === "rgb" ? { r: rgb[0], g: rgb[1], b: rgb[2] } : { x: xy[0], y: xy[1] } });
        const values: Json = how === "hs" ? { hue: h, sat: s } : how === "rgb" ? { red: rgb[0], green: rgb[1], blue: rgb[2] } : { x: xy[0], y: xy[1] }, tpl = c[`${how}_command_template`];
        return typeof tpl === "string" ? out(c[`${how}_command_topic`], render(tpl, { ...values, value: Object.values(values).join(",") }) ?? "") : out(c[`${how}_command_topic`], Object.values(values).join(","));
      };
      slider(key("hue"), "Hue", hue, 0, 360, 1, "°", v => paint(Math.round(v), saturation || 100));
      slider(key("saturation"), "Saturation", saturation, 0, 100, 1, "%", v => paint(hue ?? 0, Math.round(v)));
    }
    const effects = texts(c.effect_list);
    if (effects.length) select(key("effect"), "Effect", isJson ? str(state.effect) : read(c.effect_state_topic ?? (template ? c.state_topic : undefined), c.effect_value_template ?? c.effect_template), effects, v => isJson ? merged({ effect: v }) : template ? templated({ effect: v }) : command(c.effect_command_topic, c.effect_command_template, v));
  }
}

// ── What nothing was made of ──
const MOST = 60;   // a gateway tells its whole configuration in one message
// Fields of a message a component reads by itself, without a template
const OWN: Record<string, string[]> = {
  light: ["state", "brightness", "color", "color_temp", "effect"], siren: ["state"], valve: ["state", "position"], vacuum: ["state", "battery_level", "fan_speed"], event: ["event_type"],
  update: ["installed_version", "latest_version", "title", "release_summary", "release_url", "update_percentage", "in_progress"],
};
const FIELD = /value_json((?:\.\w+|\[\s*(?:'[^']*'|"[^"]*"|\d+)\s*\])*)/g, STEP = /\.(\w+)|\[\s*(?:'([^']*)'|"([^"]*)"|(\d+))\s*\]/g;

// Takes out of a message the field a template names; a whole message when it names none
function without(o: Json, path: string[]): Json {
  const [first, ...rest] = path;
  if (first === undefined) return {};
  if (!Object.hasOwn(o, first)) return first === "get" ? {} : o;   // value_json.get("x")
  const { [first]: at, ...others } = o;
  return rest.length && isObject(at) && Object.hasOwn(at, rest[0]) ? { ...others, [first]: without(at, rest) } : others;
}

// Everything the device's topics said that no control or reading was made from
function leftOf(entities: Entity[], name: string, t: Topics, b: Built) {
  const topics = new Map<string, { e: Entity; key: string }[]>();
  for (const e of entities) for (const [key, v] of Object.entries(e.config)) {
    const topic = str(v);
    if (topic && !/^availability/.test(key) && topicsOf({ ...e, config: { [key]: v } }).length) topics.set(topic, [...topics.get(topic) ?? [], { e, key }]);
  }
  const more: typeof b.more = [];
  for (const [topic, by] of topics) {
    const m = t.get(topic);
    if (!m || by.every(x => x.e.component === "event" || x.e.component === "device_automation")) continue;   // presses, not a state
    const [{ e, key }] = by, one = new Set(by.map(x => x.e)).size === 1, own = labelOf(e, name, words(e.component)), what = words(key.replace(/_?(state_|status_)?topic$/, "")).toLowerCase();
    const prefix = by.every(x => x.key === "json_attributes_topic") && one ? own : "";
    let said = json(m.text);
    if (!Object.keys(said).length) {
      const template = ["", "_value", "_state"].map(x => e.config[key.replace(/(_state|_status)?_topic$/, "") + x + "_template"]).find(Boolean), v = b.heard.has(topic) ? null : valueOf(template, m.text);
      if (!nothing(v)) more.push({ label: `${own} ${what}`.trim(), value: v!.slice(0, 120) });
      continue;
    }
    for (const { e, key } of by) {
      const templates = Object.entries(e.config).filter((x): x is [string, string] => /template$/.test(x[0]) && !/command|attributes/.test(x[0]) && typeof x[1] === "string");
      if (!templates.length && !OWN[e.component] && key !== "json_attributes_topic") said = {};   // the whole message is its state
      for (const f of OWN[e.component] ?? []) said = without(said, [f]);
      for (const [, v] of templates) for (const x of v.matchAll(FIELD)) {
        if (!x[1] && /^\s+is\b/.test(v.slice(x.index + x[0].length))) continue;   // only asked whether there is one
        said = without(said, [...x[1].matchAll(STEP)].map(y => y[1] ?? y[2] ?? y[3] ?? y[4]));
      }
    }
    more.push(...tracked(said, { prefix }).left());
  }
  const known = new Set(b.more.map(x => `${x.label} ${x.value}`)), fresh = more.filter(x => !SECRET.test(x.label) && !known.has(`${x.label} ${x.value}`));
  b.more.push(...fresh.slice(0, MOST));
  if (fresh.length > MOST) b.missed.push({ what: `${fresh.length - MOST} more values`, why: "It says more than fits here" });
}

const FIRST: DeviceKind[] = ["vacuum", "cover", "light", "plug", "switch", "other", "sensor", "remote"];

export function nameOf(entities: Entity[]): string {
  const about = entities.map(aboutOf).reduce<Json>((a, d) => ({ ...a, ...d }), {});
  return str(about.name)?.trim() || str(entities[0].config.name)?.trim() || str(about.model)?.trim() || "MQTT device";
}

// One device from everything it announced, and how each of its controls is sent
export function mqttDevice(id: string, entities: Entity[], t: Topics): { device: Device; sends: Map<string, Send> } {
  const about = entities.map(aboutOf).reduce<Json>((a, d) => ({ ...a, ...d }), {}), name = nameOf(entities);
  const b: Built = { controls: [], readings: [], sends: new Map(), more: [], missed: [], kinds: [], heard: new Set() };
  const sorted = [...entities].sort((x, y) => Number(!!x.config.entity_category) - Number(!!y.config.entity_category) || x.uid.localeCompare(y.uid));
  for (const e of sorted) build(e, name, t, b);
  leftOf(sorted, name, t, b);
  // Two things by the same name on one device are told apart
  for (const list of [b.controls, b.readings]) for (const x of list) { const same = (list as { label: string }[]).filter(y => y.label === x.label); if (same.length > 1) same.forEach((y, n) => { y.label = `${y.label} ${n + 1}`; }); }
  const zigbee = /zigbee2mqtt/i.test(`${str(about.via_device) ?? ""} ${texts(about.identifiers).join(" ")}`) && !/bridge/i.test(`${str(about.model) ?? ""} ${texts(about.identifiers).join(" ")}`);
  const kinds = b.kinds.length ? b.kinds : ["other" as const];
  const said = entities.map(e => available(e, t)).filter(x => x !== undefined);
  const details = [["Maker", about.manufacturer], ["Model", about.model], ["Model ID", about.model_id], ["Firmware", about.sw_version], ["Hardware", about.hw_version], ["Serial number", about.serial_number], ["Connection", zigbee ? "Zigbee, through its gateway and the MQTT broker" : "MQTT"]] as const;
  return {
    sends: b.sends,
    device: {
      id, name, model: str(about.model) ?? str(about.manufacturer), kind: FIRST.find(k => kinds.includes(k)) ?? "other", online: said.length === 0 || said.includes(true), ...(zigbee ? { radio: "zigbee" as const } : { via: "local" as const }),
      ...(b.power !== undefined ? { power: b.power } : {}), ...(b.energy !== undefined ? { energy: b.energy } : {}),
      controls: b.controls, readings: b.readings, details: details.flatMap(([l, v]) => str(v) ? [{ label: l, value: str(v)! }] : []), report: { more: b.more, missed: b.missed },
    },
  };
}
