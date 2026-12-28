import type { Device, DeviceControl } from "./types";

// A speaker that listens (ESPHome): what its page shows first, and how the rest is sorted. It may have over two hundred
// things, of which a few are used

export const isSpeaker = (d: Device) => d.controls.some(c => c.key === "talks");

// "Echo Dot microphone: Microphone mute" is "Microphone mute"
export const shortLabel = (label: string) => label.slice(label.lastIndexOf(": ") + 1).trim();

const TOGGLES = [/^conversation$/i, /^(microphone mute|mute microphone|mic mute|mute)$/i, /^alarms( on)?$/i];
const BUTTONS = [/^stop alarm/i, /^snooze/i, /^cancel request$/i];
const GROUPS: [string, RegExp][] = [
  ["Sound", /\b(volume|track|noise|playback|sound|equalizer|bass|treble|play|pause|stop playing|output)\b/i],
  ["Calls and Bluetooth", /\b(bluetooth|calls?|hang up|phones?)\b/i],
  ["Wall clock", /\bwall clock\b/i],
];

export interface MostUsed { selects: Extract<DeviceControl, { type: "select" }>[]; toggles: Extract<DeviceControl, { type: "switch" }>[]; buttons: Extract<DeviceControl, { type: "button" }>[] }

// Lists first, then switches, then buttons. A player's own mute is with the player's things
export function mostUsed(d: Device): MostUsed {
  const find = <T extends DeviceControl["type"]>(type: T, names: RegExp[]) => names.flatMap(n => (d.controls.find(c => c.type === type && !c.key.startsWith("set:mute:") && n.test(shortLabel(c.label))) as Extract<DeviceControl, { type: T }> | undefined) ?? []);
  return { selects: d.controls.filter(c => c.type === "select" && c.key === "wake") as MostUsed["selects"], toggles: find("switch", TOGGLES), buttons: find("button", BUTTONS) };
}

// New software for it: the button that installs it, and what it says ("v1.0.118")
export function updateOf(d: Device): { control: DeviceControl; version: string } | null {
  const control = d.controls.find(c => c.type === "button" && c.key.startsWith("sys:update:"));
  const value = control && d.readings.find(r => r.key === `update:${control.key.slice("sys:update:".length)}`)?.value;
  return control ? { control, version: value?.match(/: (.+)$/)?.[1] ?? "" } : null;
}

// Its other controls by what they are for; "Speaker": about the device itself
export function grouped(controls: DeviceControl[]): { title: string; controls: DeviceControl[] }[] {
  const of = (c: DeviceControl) => GROUPS.find(([, about]) => about.test(shortLabel(c.label)))?.[0] ?? "Speaker";
  return [...GROUPS.map(g => g[0]), "Speaker"].map(title => ({ title, controls: controls.filter(c => of(c) === title) })).filter(g => g.controls.length);
}
