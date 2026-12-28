// Bitfocus Companion knows a home as Home Assistant describes it: entities (light.kitchen, cover.blind) with a state in one
// word, attributes, and services that change them. Here Tiberius' devices, scenes, flows and areas become that. No Node
// imports and nothing kept: the same device always gives the same entities
import { deviceValues, type FlowSummary } from "@/lib/automations/flow-types";
import { settable, type Scene } from "@/lib/automations/scene-types";
import type { ControlValue } from "@/lib/integrations/control";
import { acKey } from "@/lib/integrations/ac";
import { mediaKey, optionLabel } from "@/lib/integrations/media";
import { isLight, isNetworkClient, isOpenCover, powerSwitchesOf } from "@/lib/integrations/state";
import type { Device, DeviceControl, MediaKey } from "@/lib/integrations/types";
import type { AreaRow } from "@/lib/location/areas";

type Of<T extends DeviceControl["type"]> = Extract<DeviceControl, { type: T }>;
export type Data = Record<string, unknown>;
// What a service comes down to: controls of the device, in this order; or a scene, a flow, a flow turned on or off
export type Order = { control: DeviceControl; value?: ControlValue; valueLabel?: string } | { scene: number } | { flow: number } | { enable: number; on: boolean };
export interface Entity {
  ref: string;      // what it is in Tiberius, whatever its name: the entity id given to it stays (ids.ts)
  domain: string;
  name: string;
  state: string;
  attributes: Data;
  device?: { integrationId: number; id: string; name: string };
  can: Record<string, (d: Data) => Order[]>;   // by service, without its domain
}

const num = (v: unknown) => { const n = typeof v === "string" && v.trim() ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) ? n : null; };
const need = (v: unknown, what: string) => { const n = num(v); if (n === null) throw new Error(`${what} is missing`); return n; };
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const press = (control: DeviceControl): Order => ({ control });
const turn = (control: DeviceControl, on: boolean): Order => ({ control, value: on });

// A number as people see it (Matter keeps 2150 for 21.5°), and back to what the device takes: on its steps, within its limits
const shown = (c: Of<"number">, v = c.value) => v === null ? null : v / 10 ** (c.scale ?? 0);
function put(c: Of<"number">, v: number): Order {
  const step = c.step || 1, value = clamp(Number((c.min + Math.round((v * 10 ** (c.scale ?? 0) - c.min) / step) * step).toFixed(6)), c.min, c.max);
  return { control: c, value, valueLabel: `${shown(c, value)}${c.unit ? ` ${c.unit}` : ""}` };
}
// In percent of what it can be; a value that is in percent already stays as it is (1 % is the least light, never off)
const inPercent = (c: Of<"number">) => c.min >= 0 && c.max === 100 && !c.scale;
const percentOf = (c: Of<"number">) => c.value === null ? null : inPercent(c) ? c.value : Math.round((c.value - c.min) / ((c.max - c.min) || 1) * 100);
const putPercent = (c: Of<"number">, p: number): Order => inPercent(c) ? put(c, p) : { ...put({ ...c, scale: 0 }, c.min + (c.max - c.min) * p / 100), valueLabel: `${p} %` };

function choose(c: Of<"select">, wanted: unknown): Order {
  const text = String(wanted ?? "").trim().toLowerCase(), o = c.options.find(x => x.value === wanted) ?? c.options.find(x => x.label.toLowerCase() === text || x.value.toLowerCase() === text);
  if (!o) throw new Error(`"${wanted}" isn't one of ${c.options.map(x => x.label).join(", ")}`);
  return { control: c, value: o.value, valueLabel: o.label };
}
function step(c: Of<"select">, by: 1 | -1): Order {
  const at = c.options.findIndex(o => o.value === c.value), n = c.options.length;
  return choose(c, c.options[at < 0 ? 0 : (at + by + n) % n]?.value);
}

// Which channel of the device a control or reading is about, to put those of one light, cover or thermostat together:
// "light:0:brightness" and "light:0" are "0", "percent_control_2" and "control_2" are "2"
const WHAT = /thermostat_mode|heat_to|cool_to|setpoint|target_temp\w*|temp_set|set_temp|temperature|percent_control|bright_value|brightness|switch_led|cover_state|work_state|lock_state|position|unlock|control|switch|cover|light|state|power|relay|door|lock|mode|temp|high|low/g;
const channel = (key: string) => key.replace(WHAT, "").replace(/[:_|]+/g, "");
// The one of its channel; the only one there is belongs to the only one it can be of
const of = <T extends { key: string }>(list: T[], key: string, only: boolean) => list.find(x => channel(x.key) === channel(key)) ?? (only && list.length === 1 ? list[0] : undefined);

// A mode in the words of Home Assistant
const HVAC: [RegExp, string][] = [[/heat.*cool|cool.*heat/, "heat_cool"], [/off/, "off"], [/cool|cold/, "cool"], [/heat|hot|warm/, "heat"], [/dry|wet|dehum/, "dry"], [/fan|wind/, "fan_only"], [/auto/, "auto"]];
const hvac = (o: { value: string; label: string }) => { const s = `${o.value} ${o.label}`.toLowerCase(); return HVAC.find(([r]) => r.test(s))?.[1] ?? o.label.toLowerCase().replace(/[^a-z0-9]+/g, "_"); };
const DOING: Record<string, string> = { heating: "heating", cooling: "cooling", drying: "drying", idle: "idle", fan: "fan", off: "off", defrosting: "defrosting" };

const ON = /^(on|open|detected|motion|connected|yes|online|pressed|attached|playing|up|wet|hot|low|unlocked|problem|unsafe|occupied|home)$/i;

// Everything a device is and has, each as the entity Companion has actions and feedbacks for. Something on the network that
// isn't the network's own (a phone, a computer) stays out, as in the lists of Tiberius
export function entitiesOf(integrationId: number, d: Device): Entity[] {
  if (isNetworkClient(d)) return [];
  const out: Entity[] = [], used = new Set<string>(), controls = settable(d), device = { integrationId, id: d.id, name: d.name };
  const add = (domain: string, key: string, name: string, state: string, attributes: Data = {}, can: Entity["can"] = {}, always = false) =>
    out.push({ ref: `${domain}|${integrationId}:${d.id}|${key}`, domain, name, state: d.online || always ? state : "unavailable", attributes, device, can });
  const typed = <T extends DeviceControl["type"]>(type: T) => controls.filter((c): c is Of<T> => c.type === type && !used.has(c.key));
  const named = (label: string) => label.toLowerCase().startsWith(d.name.toLowerCase()) ? label : `${d.name} ${label}`;
  const onOff = (s: Of<"switch">) => ({ turn_on: () => [turn(s, true)], turn_off: () => [turn(s, false)], toggle: () => [turn(s, !s.on)] });
  const power = powerSwitchesOf(d).filter(s => controls.includes(s));

  // Air conditioners and thermostats: a temperature to set, with a mode or a switch
  const targets = typed("number").filter(c => !/^set:|fan|_f$/.test(c.key) && (c.key === acKey("temp") || /temp_?set|set_?temp|setpoint|heat_to|cool_to|target_?temp/i.test(c.key)) && !/%|K/.test(c.unit ?? ""));
  const modes = typed("select").filter(c => /(^|[:_])mode(:|$)/.test(c.key) && !/fan|swing|preset|wind|^set:/.test(c.key));
  const zones = [...new Set(targets.map(t => channel(t.key)))];
  for (const zone of zones) {
    const own = targets.filter(t => channel(t.key) === zone), one = zones.length === 1, mode = of(modes, own[0].key, one), sw = of(power, own[0].key, one);
    if (!mode && !sw && d.kind !== "ac") continue;
    const cool = own.find(t => /cool|high/.test(t.key)), heat = own.find(t => /heat|low/.test(t.key)), chosen = mode?.options.find(o => o.value === mode.value), now = chosen && hvac(chosen);
    const target = own.length > 1 && now === "cool" ? cool ?? own[0] : own[0], on = sw ? sw.on : now !== undefined && now !== "off";
    const offered = [...new Set([...sw || mode?.options.some(o => hvac(o) === "off") ? ["off"] : [], ...mode ? mode.options.map(hvac) : ["heat"]])];
    const temp = d.readings.find(r => /temp/i.test(r.key) && !/set|target|outdoor|outside/i.test(r.key) && /^-?[\d.]+ ?(°|℃|℉)/.test(r.value)), doing = d.readings.find(r => /^(action|thermostat_state)(:|$)/.test(r.key))?.value.toLowerCase();
    const off = (): Order[] => sw ? [turn(sw, false)] : [choose(mode!, mode!.options.find(o => hvac(o) === "off")?.value)];
    // By infrared every signal is the whole state: a mode or a temperature also turns it on
    const wake = (): Order[] => sw && !sw.on && !d.ac ? [turn(sw, true)] : [];
    const start = (): Order[] => sw ? [turn(sw, true)] : [choose(mode!, (mode!.options.find(o => /auto|heat_cool/.test(hvac(o))) ?? mode!.options.find(o => hvac(o) !== "off"))?.value)];
    if (sw) used.add(sw.key);
    own.forEach(t => used.add(t.key));
    add("climate", own[0].key, zones.length > 1 ? named(own[0].label) : d.name, !on ? "off" : now && now !== "off" ? now : "heat", {
      hvac_modes: offered, temperature: shown(target), min_temp: shown(target, target.min), max_temp: shown(target, target.max), target_temp_step: shown(target, target.step),
      ...(cool && heat ? { target_temp_low: shown(heat), target_temp_high: shown(cool) } : {}), ...(temp ? { current_temperature: parseFloat(temp.value) } : {}), ...(doing && DOING[doing] ? { hvac_action: DOING[doing] } : on ? {} : { hvac_action: "off" }),
    }, {
      turn_on: () => on ? [] : start(), turn_off: off, toggle: () => on ? off() : start(),
      set_hvac_mode: x => {
        if (x.hvac_mode === "off") return off();
        if (!mode) return sw && offered.includes(String(x.hvac_mode)) ? [turn(sw, true)] : [choose({ type: "select", key: "", label: "", value: "", options: offered.map(o => ({ value: o, label: o })) }, x.hvac_mode)];
        return [...wake(), choose(mode, mode.options.find(o => hvac(o) === x.hvac_mode)?.value ?? x.hvac_mode)];
      },
      set_temperature: x => {
        const low = num(x.target_temp_low), high = num(x.target_temp_high);
        if (heat && cool && (low !== null || high !== null)) return [...low !== null ? [put(heat, low)] : [], ...high !== null ? [put(cool, high)] : []];
        return [put(target, need(x.temperature, "The temperature"))];
      },
    });
  }

  // Lights: a lamp, or a relay named after one, with its brightness
  const lamps = power.filter(s => !used.has(s.key) && isLight(d, s.label)), levels = typed("number").filter(c => /bright/i.test(c.key) && !/min|max|^set:/i.test(c.key));
  for (const s of lamps) {
    const level = of(levels, s.key, lamps.length === 1), at = level && percentOf(level);
    used.add(s.key);
    if (level) used.add(level.key);
    const lit = (x: Data): Order[] => {
      const by = num(x.brightness_step_pct) ?? (num(x.brightness_step) === null ? null : num(x.brightness_step)! / 2.55), raw = num(x.brightness);
      const wanted = by !== null ? (s.on ? at ?? 0 : 0) + by : num(x.brightness_pct) ?? (raw === null ? null : raw / 2.55);
      if (wanted === null || !level) return wanted !== null && wanted <= 0 ? [turn(s, false)] : [turn(s, true)];
      return wanted <= 0 ? [turn(s, false)] : [...s.on ? [] : [turn(s, true)], putPercent(level, clamp(Math.round(wanted), 1, 100))];
    };
    add("light", s.key, lamps.length > 1 || power.length > 1 ? named(s.label) : d.name, s.on ? "on" : "off", level ? { supported_color_modes: ["brightness"], brightness: s.on ? Math.round((at ?? 100) * 255 / 100) : null } : { supported_color_modes: ["onoff"] },
      { ...onOff(s), turn_on: lit, toggle: x => s.on ? [turn(s, false)] : lit(x) });
  }

  // Blinds, curtains, gates and valves with Open, Stop and Close
  const buttons = typed("button"), opens = buttons.filter(b => /[:_]open$/.test(b.key) && buttons.some(x => x.key === b.key.replace(/open$/, "close")));
  for (const open of opens) {
    const base = open.key.slice(0, -5), close = buttons.find(b => b.key === open.key.replace(/open$/, "close"))!, stop = buttons.find(b => b.key === open.key.replace(/open$/, "stop"));
    const place = of(typed("number").filter(c => /position|percent_control/.test(c.key) && !/slat|tilt/.test(c.key)), base, opens.length === 1), at = place && percentOf(place);
    const said = of(d.readings.filter(r => /state|cover|door/.test(r.key)), base, opens.length === 1)?.value.toLowerCase() ?? "";
    const state = /^(opening|closing)$/.test(said) ? said : typeof at === "number" ? at > 0 ? "open" : "closed" : /open/.test(said) ? "open" : /closed/.test(said) ? "closed" : opens.length === 1 && isOpenCover(d) ? "open" : "unknown";
    for (const c of [open, close, stop, place]) if (c) used.add(c.key);
    const up = () => [press(open)], down = () => [press(close)], halt = () => { if (!stop) throw new Error(`${d.name} can't be stopped half way`); return [press(stop)]; };
    add("cover", base, opens.length > 1 ? named(open.label.replace(/\bopen\b:?/i, "").replace(/[:\s]+$/, "").trim() || base) : d.name, state, typeof at === "number" ? { current_position: at } : {}, {
      open_cover: up, close_cover: down, stop_cover: halt, toggle: () => state === "open" || state === "opening" ? down() : up(), turn_on: up, turn_off: down,
      set_cover_position: x => {
        const p = clamp(need(x.position, "The position"), 0, 100);
        if (place) return [putPercent(place, p)];
        if (p === 0 || p === 100) return p ? up() : down();
        throw new Error(`${d.name} only opens and closes: it has no position`);
      },
    });
  }

  // Locks
  const locks = typed("button").filter(b => /^lock(:|$)/.test(b.key));
  for (const lock of locks) {
    const unlock = typed("button").find(b => b.key === lock.key.replace(/^lock/, "unlock"));
    const said = of(d.readings.filter(r => /^lock_state/.test(r.key)), lock.key, locks.length === 1)?.value.toLowerCase();
    used.add(lock.key);
    if (unlock) used.add(unlock.key);
    add("lock", lock.key, locks.length > 1 ? named(lock.label) : d.name, !said ? "unknown" : /^(locked|unlocked|locking|unlocking|jammed|open|opening)$/.test(said) ? said : "unlocked", {},
      { lock: () => [press(lock)], ...(unlock ? { unlock: () => [press(unlock)] } : {}) });
  }

  // Players. Their controls are also there one by one, below
  if (d.media) {
    const m = d.media, get = <T extends DeviceControl["type"]>(k: MediaKey, type: T) => {
      const c = controls.find((x): x is Of<T> => x.key === mediaKey(k) && x.type === type);
      if (!c) throw new Error(`${d.name} can't do that now`);
      return c;
    };
    const louder = (by: number) => () => { const c = get("volume", "number"); return [put(c, (c.value ?? 0) + by)]; };
    const tap = (k: MediaKey) => () => [press(get(k, "button"))];
    add("media_player", "player", d.name, m.state, {
      ...(m.title ? { media_title: m.title } : {}), ...(m.artist ? { media_artist: m.artist } : {}), ...(m.album ? { media_album_name: m.album } : {}), ...(m.volume !== undefined ? { volume_level: m.volume / 100 } : {}),
      ...(m.shuffle !== undefined ? { shuffle: m.shuffle } : {}), ...(m.repeat ? { repeat: m.repeat } : {}), ...(m.sources ? { source: m.sources.find(s => s.value === m.source)?.label ?? m.on ?? null, source_list: m.sources.map(s => s.label) } : {}),
    }, {
      media_play: tap("play"), media_pause: tap("pause"), media_play_pause: () => tap(m.state === "playing" ? "pause" : "play")(), media_next_track: tap("next"), media_previous_track: tap("previous"),
      volume_set: x => [put(get("volume", "number"), need(x.volume_level, "The volume") * 100)], volume_up: louder(5), volume_down: louder(-5),
      select_source: x => [choose(get("source", "select"), x.source)], shuffle_set: x => [turn(get("shuffle", "switch"), x.shuffle === true)], repeat_set: x => [choose(get("repeat", "select"), x.repeat)],
    });
  }

  // Everything else, as what it is
  const switches = typed("switch");
  for (const s of switches) add("switch", s.key, power.length === 1 && power[0] === s ? d.name : named(s.label), s.on ? "on" : "off", {}, onOff(s));
  for (const b of typed("button")) add("button", b.key, named(b.label), "unknown", {}, { press: () => [press(b)], turn_on: () => [press(b)] });
  for (const s of typed("select")) add("input_select", s.key, named(s.label), optionLabel(s, s.value) ?? (s.value || "unknown"), { options: s.options.map(o => o.label) },
    { select_option: x => [choose(s, x.option)], select_next: () => [step(s, 1)], select_previous: () => [step(s, -1)], select_first: () => [choose(s, s.options[0]?.value)], select_last: () => [choose(s, s.options.at(-1)?.value)] });
  for (const n of typed("number")) add("number", n.key, named(n.label), String(shown(n) ?? "unknown"), { min: shown(n, n.min), max: shown(n, n.max), step: shown(n, n.step), ...(n.unit ? { unit_of_measurement: n.unit } : {}) },
    { set_value: x => [put(n, need(x.value, "The value"))] });

  // What it reports: a number with its unit, one of two states, or words
  const values = new Map(deviceValues(d).map(v => [v.key, v]));
  const metered = (key: string) => (key === "power" && d.power !== undefined) || (key === "energy" && d.energy !== undefined);
  for (const r of d.readings) {
    const v = values.get(r.key), words = r.words ?? (v?.kind === "text" ? v.options?.map(o => o.value) : undefined);
    if (metered(r.key) || controls.some(c => c.key === r.key)) continue;
    if (words?.length === 2) add("binary_sensor", r.key, named(r.label), r.value === (words.find(w => ON.test(w)) ?? words[0]) ? "on" : "off");
    else if (v?.kind === "number" && typeof v.value === "number") {
      const kilo = v.unit === "kW";   // a socket that says 950 W, then 1.2 kW: always the same unit
      add("sensor", r.key, named(r.label), String(kilo ? Math.round(v.value * 1000) : v.value), v.unit ? { unit_of_measurement: kilo ? "W" : v.unit } : {});
    } else add("sensor", r.key, named(r.label), r.value || "unknown");
  }
  if (d.power !== undefined) add("sensor", "power", named("Power"), String(Math.round(d.power * 10) / 10), { unit_of_measurement: "W" });
  if (d.energy !== undefined) add("sensor", "energy", named("Energy"), String(Math.round(d.energy) / 1000), { unit_of_measurement: "kWh" });
  add("binary_sensor", "online", named("online"), d.online ? "on" : "off", { device_class: "connectivity" }, {}, true);
  return out;
}

// Scenes; flows, to turn on or off, and to start when they have a card for that; the lights of each area together
export function homeEntities(scenes: Pick<Scene, "id" | "name">[], flows: Pick<FlowSummary, "id" | "name" | "enabled" | "graph">[]): Entity[] {
  return [
    ...scenes.map((s): Entity => ({ ref: `scene|${s.id}`, domain: "scene", name: s.name, state: "unknown", attributes: {}, can: { turn_on: () => [{ scene: s.id }] } })),
    ...flows.map((f): Entity => ({ ref: `input_boolean|${f.id}`, domain: "input_boolean", name: `Flow ${f.name}`, state: f.enabled ? "on" : "off", attributes: {}, can: {
      turn_on: () => [{ enable: f.id, on: true }], turn_off: () => [{ enable: f.id, on: false }], toggle: () => [{ enable: f.id, on: !f.enabled }],
    } })),
    ...flows.filter(f => f.graph.cards.some(c => c.type === "manual")).map((f): Entity => ({ ref: `script|${f.id}`, domain: "script", name: f.name, state: "off", attributes: {}, can: { turn_on: () => [{ flow: f.id }] } })),
  ];
}

// members: the entity ids of the area's lights. The server passes what a group is told on to each of them
export function areaGroup(a: Pick<AreaRow, "id" | "name">, members: { id: string; state: string }[]): Entity {
  const there = members.filter(m => m.state !== "unavailable");
  return { ref: `group|${a.id}`, domain: "group", name: `${a.name} lights`, state: !there.length ? "unavailable" : there.some(m => m.state === "on") ? "on" : "off", attributes: { entity_id: members.map(m => m.id) }, can: {} };
}

// The services Companion lists under "Call Service", with what each takes
const FIELDS: Record<string, string[]> = {
  "light.turn_on": ["brightness_pct", "brightness_step_pct"], "light.toggle": ["brightness_pct"], "cover.set_cover_position": ["position"], "climate.set_hvac_mode": ["hvac_mode"], "climate.set_temperature": ["temperature", "target_temp_low", "target_temp_high"],
  "input_select.select_option": ["option"], "number.set_value": ["value"], "media_player.volume_set": ["volume_level"], "media_player.select_source": ["source"], "media_player.shuffle_set": ["shuffle"], "media_player.repeat_set": ["repeat"],
};
const ONOFF = ["turn_on", "turn_off", "toggle"];
const NAMES: Record<string, string[]> = {
  homeassistant: ONOFF, light: ONOFF, switch: ONOFF, group: ONOFF, input_boolean: ONOFF, climate: [...ONOFF, "set_hvac_mode", "set_temperature"], cover: ["open_cover", "close_cover", "stop_cover", "toggle", "set_cover_position"], lock: ["lock", "unlock"],
  button: ["press"], scene: ["turn_on"], script: ["turn_on"], number: ["set_value"], input_select: ["select_option", "select_next", "select_previous", "select_first", "select_last"],
  media_player: ["media_play", "media_pause", "media_play_pause", "media_next_track", "media_previous_track", "volume_set", "volume_up", "volume_down", "select_source", "shuffle_set", "repeat_set"],
};
export const SERVICES = Object.fromEntries(Object.entries(NAMES).map(([domain, list]) => [domain, Object.fromEntries(list.map(s => {
  const name = s.replace(/_/g, " ");
  return [s, { name: name[0].toUpperCase() + name.slice(1), description: "", fields: Object.fromEntries((FIELDS[`${domain}.${s}`] ?? []).map(f => [f, {}])), target: { entity: [domain === "homeassistant" ? {} : { domain: [domain] }] } }];
}))]));
