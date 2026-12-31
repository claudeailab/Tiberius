import { entitiesOf } from "@/lib/companion/entities";
import type { ControlValue } from "@/lib/integrations/control";
import { optionLabel } from "@/lib/integrations/media";
import { isLight, isNetworkClient, powerSwitchesOf } from "@/lib/integrations/state";
import type { Device, DeviceControl } from "@/lib/integrations/types";
import { numberOf } from "./flow-types";

// What is sent to one device when several are told at once: the devices of an area, of the whole home, or of a flow's own group

// The lamps of a device: a light, or the relays of a switch or in another device that are named after one
export const lightsOf = (d: Device) => isNetworkClient(d) ? [] : powerSwitchesOf(d).filter(s => isLight(d, s));

export type GroupDo = "on" | "off" | "open" | "close";
export interface Send { control: DeviceControl; value?: ControlValue; valueLabel?: string }

// level: a light's brightness in %; what has none only turns on
export function groupSends(d: Device, act: GroupDo, level?: number): Send[] {
  if (act === "open" || act === "close") return entitiesOf(0, { ...d, online: true }).filter(e => e.domain === "cover").flatMap(e => e.can[`${act}_cover`]({}) as Send[]);
  // Every switch is told, also one that seems right already: what is known of it can be minutes old
  const power = powerSwitchesOf(d), lit = act === "on" && level ? entitiesOf(0, { ...d, online: true }).filter(e => e.domain === "light").flatMap(e => e.can.turn_on({ brightness_pct: level }) as Send[]) : [];
  const done = new Set(lit.map(s => s.control.key));
  // Its brightness turns a lamp that is on already up or down, and says nothing of its switch
  return [...power.filter(s => !done.has(s.key)).map(control => ({ control, value: act === "on" })), ...lit];
}

// One thing set to a value as people say it: true, "on", 21.5, an option
export function sendOf(d: Device, key: string, wanted: unknown): Send {
  const control = d.controls.find(x => x.key === key);
  if (!control) throw new Error(`${d.name} has no ${key}`);
  if (control.type === "button") return { control };
  if (control.type === "switch") {
    const word = String(wanted ?? "off").trim().toLowerCase(), on = ["on", "true", "yes", "1"].includes(word);   // an answer from elsewhere says it in other words
    if (!on && !["off", "false", "no", "0", "toggle"].includes(word)) throw new Error(`${d.name}: ${control.label} is turned on or off, not “${word.slice(0, 50)}”`);
    return { control, value: word === "toggle" ? !control.on : on };
  }
  if (control.type === "select") {
    const value = control.options.find(o => o.value === String(wanted) || o.label.toLowerCase() === String(wanted).toLowerCase())?.value ?? String(wanted);
    return { control, value, valueLabel: optionLabel(control, value) };
  }
  const n = numberOf(wanted), scale = 10 ** (control.scale ?? 0);
  if (n === null) throw new Error("No number set");
  const value = Math.round(n * scale);
  if (value < control.min || value > control.max) throw new Error(`${d.name}: ${control.label} takes ${control.min / scale} to ${control.max / scale}, not ${n}`);
  return { control, value, valueLabel: `${value / scale}${control.unit ? ` ${control.unit}` : ""}` };
}

// So much more or less than it is now, as far as it goes
export function movedBy(d: Device, key: string, by: number): Send {
  const control = d.controls.find(x => x.key === key);
  if (!control) throw new Error(`${d.name} has no ${key}`);
  if (control.type !== "number") throw new Error(`${d.name}: ${control.label} isn't a number`);
  if (control.value === null) throw new Error(`${d.name}: ${control.label} isn't known now`);
  const scale = 10 ** (control.scale ?? 0), value = Math.min(control.max, Math.max(control.min, Math.round(control.value + by * scale)));
  return { control, value, valueLabel: `${value / scale}${control.unit ? ` ${control.unit}` : ""}` };
}

// How a device was before a flow changed it: every control that was set, and what turns it on and off, by key
export type Before = Map<string, ControlValue>;
export function noteBefore(was: Before, d: Device, keys: string[]) {
  for (const c of d.controls) {
    if (was.has(c.key) || !(keys.includes(c.key) || powerSwitchesOf(d).some(s => s.key === c.key))) continue;
    if (c.type === "switch") was.set(c.key, c.on);
    else if (c.type === "number" && c.value !== null) was.set(c.key, c.value);
    else if (c.type === "select" && c.value !== "") was.set(c.key, c.value);
  }
}
// What puts it back. What was off is only turned off: setting its brightness would light it. keys: only these of it
export function backSends(d: Device, was: Before, keys?: string[]): Send[] {
  const power = powerSwitchesOf(d).map(s => s.key), off = power.some(k => was.has(k)) && power.every(k => was.get(k) !== true);
  const mine = [...was].filter(([k]) => power.includes(k) ? !keys || keys.includes(k) || (off && keys.length > 0) : !off && (!keys || keys.includes(k)));
  const order = ([k, v]: [string, ControlValue]) => power.includes(k) ? v === true ? 0 : 2 : 1;
  return mine.sort((a, b) => order(a) - order(b)).flatMap(([k, value]) => {
    const control = d.controls.find(x => x.key === k);
    if (!control) return [];
    const scale = control.type === "number" ? 10 ** (control.scale ?? 0) : 1;
    return [{ control, value, valueLabel: control.type === "number" ? `${Number(value) / scale}${control.unit ? ` ${control.unit}` : ""}` : control.type === "select" ? optionLabel(control, value) : undefined }];
  });
}

// The lights, plugs and switches of an area, or the lights of the whole home. A relay named after its lamp is a light
export function areaSends(d: Device, what: string, on: boolean, level?: number): Send[] {
  const all = groupSends(d, on ? "on" : "off", what === "switches" ? undefined : level);
  if (what === "lights") return isLight(d) ? all : all.filter(s => isLight(d, s.control));
  return (what === "switches" ? ["switch", "plug"] : ["light", "switch", "plug"]).includes(d.kind) || (what === "all" && all.some(s => isLight(d, s.control))) ? all : [];
}
