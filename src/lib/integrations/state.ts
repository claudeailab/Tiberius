// A device's state in words that pages share (no Node imports): what wants attention, what is on. Used by the device
// cards and by dashboards' alert badges.
import type { Device, DeviceControl, Reading } from "./types";

// A state that wants attention (a door left open, motion, an object in view) or that is all right; null: neither
const ATTENTION = /^(open|opened|detected|motion|alarm|leak|wet|smoke|on|yes|ringing|tamper(ed)?)$/i;
const CALM = /^(closed|clear|no motion|dry|off|no|ok|normal|idle)$/i;
export function attentionOf(r: Reading): boolean | null {
  if (r.quiet) return null;
  if (ATTENTION.test(r.value)) return true;
  if (CALM.test(r.value)) return false;
  if (/^\d+$/.test(r.value)) return Number(r.value) > 0;   // objects counted now (Frigate)
  return null;
}

// A phone, a computer… as UniFi tells of it: not the network's own hardware. There can be hundreds, so they have their own
// tab on the integration's page and their own group in flows, and stay out of cards, areas, scenes and the list of devices
export const isNetworkClient = (d: Pick<Device, "id" | "kind">) => d.kind === "network" && d.id.startsWith("client-");
export const NETWORK_CLIENTS = "Network clients";
// "Connected", "Not connected" or "Blocked"
export const clientState = (d: Device) => d.readings.find(r => r.key === "network")?.value ?? "Not connected";
export const clientConnected = (d: Device) => clientState(d) === "Connected";

// "6 devices"; a network's clients are counted by themselves: "6 devices, 18 clients"
// What a network client is connected to (an access point and its Wi-Fi, a switch's port)
export const whereOf = (d: Device) => d.readings.find(r => r.key === "where")?.value;
export function countOf(devices: Device[]) {
  const clients = devices.filter(isNetworkClient).length, n = devices.length - clients;
  return `${n} device${n === 1 ? "" : "s"}${clients ? `, ${clients} client${clients === 1 ? "" : "s"}` : ""}`;
}

// Readings that are states (door, motion, objects), not measurements or diagnostics
export const trackedOf = (d: Device) => d.readings.filter(r => r.track && r.group !== "diagnostic");

// A door, a window or whatever else opens and closes, by what it says: never by its name. A blind's state is quiet
export const opens = (r: Reading) => !!r.track && !r.quiet && (r.words ? r.words.includes("Open") && r.words.includes("Closed") : /^(open|closed)$/i.test(r.value));

// The same for the whole device. A wall display's motion sensor, buttons and wall switch are there to wake and work the
// display itself: someone walking by says nothing about the light on its relay. A card of that one state still shows it
export const deviceAttention = (d: Device, r: Reading) => d.kind === "display" && /^(motion|input)\b/.test(r.key) ? null : attentionOf(r);

// A state in words: a count says what it counts ("Person 1"), any other state speaks for itself ("Open")
export const stateText = (r: Reading) => /^\d+$/.test(r.value) ? `${r.label} ${r.value}` : r.value;

// What wants attention on a device, in one phrase: "Entrance Door open", "Hall Camera: Person 1, Car 2"
export function attentionText(d: Device): string | null {
  const now = trackedOf(d).filter(r => deviceAttention(d, r));
  if (!now.length) return null;
  return now.length === 1 && stateText(now[0]) === now[0].value ? `${d.name} ${now[0].value.toLowerCase()}` : `${d.name}: ${now.map(r => stateText(r) === r.value ? `${r.label} ${r.value.toLowerCase()}` : stateText(r)).join(", ")}`;
}

// By its key; a stored code that an air conditioner's remote stands for now still works where it was placed
export const controlOf = (d: Device, key: string): DeviceControl | undefined => d.controls.find(c => c.key === key) ?? d.infrared?.codes.find(c => c.key === key);

export const switchesOf = (d: Device) => d.controls.filter((c): c is Extract<DeviceControl, { type: "switch" }> => c.type === "switch");

// The switches that are the device's on / off (a camera's switches are settings: lights, alerts…; a media player's
// are mute and shuffle; a vacuum's are child lock and do not disturb; a wall display's are its screen's, but for its relay; a blind's motor direction is one too, but a
// garage door's "switch" opens it). A child lock is never one: a socket with its lock off is still fully on; nor is a
// setting ("set:…"): what its maker calls configuration; nor a speaker's conversation, nor what an air conditioner has besides (turbo…)
// Tuya names what turns on and off "switch…": beside one, any other switch (overcharge protection, backlight) is a setting
const TUYA_SWITCH = /^switch(_\d+|_led|_usb\d+)?$/;
export function powerSwitchesOf(d: Device) {
  if (d.kind === "camera" || d.kind === "media" || d.kind === "vacuum") return [];
  const all = switchesOf(d).filter(c => !/child_?lock|^set:|^talks$|^ac:(?!power$)/i.test(c.key) && ((d.kind !== "cover" && d.kind !== "display") || c.key.startsWith("switch")));
  const own = all.filter(c => TUYA_SWITCH.test(c.key));
  return own.length ? own : all;
}

// The relays and lamps in a device that is something else itself: a wall display's relay, a camera's floodlight. Whoever chooses
// devices sees each as one of its own, apart from the device. A switch, a plug or a light is what it turns on and off
export const partsOf = (d: Device) => ["switch", "plug", "light"].includes(d.kind) ? [] : switchesOf(d).filter(c => c.part);

// A switch in a device that is something else may only be a setting its maker didn't call one ("Mute"): a part by its kind or its name
export const partOf = (what: string, label: string, outlet: boolean): { part?: "relay" | "light" } => what === "light" ? { part: "light" } : what === "switch" && (outlet || /\b(relay|outlet|socket|plug|lamp|light)s?\b/i.test(label)) ? { part: "relay" } : {};

// What its maker calls configuration, on a device that has a lot of it (a voice speaker has over a hundred: its microphones,
// its lights…): apart from what is used every day. Few of them stand with the rest
const MANY = 8;
export function settingsOf(d: Device): DeviceControl[] {
  const all = d.controls.filter(c => c.key.startsWith("set:"));
  return all.length > MANY ? all : [];
}

// A blind, curtain, gate or garage door that isn't fully closed: what its state says ("Partly open"), else its position
export function isOpenCover(d: Device): boolean {
  if (d.kind !== "cover" || !d.online) return false;
  const states = d.readings.filter(r => /state/i.test(`${r.key} ${r.label}`));
  if (states.some(r => /\bopen(ed|ing)?\b|^closing$/i.test(r.value))) return true;
  if (states.some(r => /^closed$/i.test(r.value))) return false;
  return d.controls.some(c => c.type === "number" && /position|percent_control/i.test(c.key) && !/slat|tilt/i.test(c.key) && c.value !== null && c.value > c.min);
}

export const isOn = (d: Device) => d.online && powerSwitchesOf(d).some(c => c.on);

// A relay named after the light it switches is a light to the person looking for it
const LIGHT = /light(s|ing)?\b|\b(lamps?|bulbs?|chandeliers?|spots?|leds?)\b|φως|φώτ|φωτ|λάμπ|λαμπ/i;
export const isLight = (d: Pick<Device, "kind" | "name">, control?: { label: string; part?: "relay" | "light" }) => d.kind === "light" || (["switch", "plug"].includes(d.kind) && LIGHT.test(`${d.name} ${control?.label ?? ""}`)) || (!!control?.part && (control.part === "light" || LIGHT.test(control.label)));   // a part has a name of its own

// Something wrong that a device tells itself: a fault, an error, or its battery nearly empty; null: nothing
const WRONG = /^(problem|fault|error|jammed|stuck|critical|low battery|wheels jammed|robot trapped)$/i, NOTHING = /^(none|no|ok|normal|off|clear|fine|0|—|no (error|fault|problem)s?)?$/i;
export const faultReading = (d: Device) => d.readings.find(x => WRONG.test(x.value) || (/^(fault|faults|error|problem|dock)$/i.test(x.label) && !NOTHING.test(x.value))
    || (/^battery( level)?$/i.test(x.label) && (/^low$/i.test(x.value) || (/^\d+(\.\d+)? ?%$/.test(x.value) && parseFloat(x.value) <= 15))));
export function faultOf(d: Device): string | null {
  const r = faultReading(d);
  return r ? `${r.label} ${r.value}` : null;
}

// When a dashboard card counts on its page's button: auto (whatever is on, wants attention or is wrong), when it is on,
// when it is off, when it is offline, or never
export const ALERT_RULES = [
  { value: "auto", label: "On, open, detected or something wrong" },
  { value: "on", label: "When it is on or open" },
  { value: "off", label: "When it is off" },
  { value: "offline", label: "When it goes offline" },
  { value: "never", label: "Never" },
] as const;
export type AlertRule = (typeof ALERT_RULES)[number]["value"];

export function alerting(d: Device | undefined, rule: AlertRule): boolean {
  if (!d || rule === "never") return false;
  if (rule === "offline") return !d.online;
  if (!d.online) return false;
  const attention = trackedOf(d).some(r => deviceAttention(d, r) === true);
  if (rule === "on") return isOn(d) || attention || trackedOf(d).some(r => r.quiet && /open/i.test(r.value));
  if (rule === "off") return powerSwitchesOf(d).length > 0 && !isOn(d);
  return attention || (d.kind === "light" && isOn(d));
}

// The first buttons of a remote or a vacuum, as its cards have them
export const firstButtons = (d: Device) => d.controls.filter(c => c.type === "button" && !c.key.startsWith("sys:")).slice(0, 4);

// The value as shown: device units ÷ 10^scale, with the unit
export function shownValue(c: Extract<DeviceControl, { type: "number" }>, v: number | null) {
  if (v === null) return "—";
  return `${Math.round(v / 10 ** (c.scale ?? 0) * 1000) / 1000}${c.unit ? ` ${c.unit}` : ""}`;
}
