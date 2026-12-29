import { entitiesOf } from "@/lib/companion/entities";
import type { ControlValue } from "@/lib/integrations/control";
import { optionLabel } from "@/lib/integrations/media";
import { isLight, isNetworkClient, powerSwitchesOf } from "@/lib/integrations/state";
import type { Device, DeviceControl } from "@/lib/integrations/types";
import { numberOf } from "./flow-types";

// What is sent to one device when several are told at once: the devices of an area, of the whole home, or of a flow's own group

// The lamps of a device: a light, or the relays of a display or switch that are named after one
export const lightsOf = (d: Device) => isNetworkClient(d) ? [] : powerSwitchesOf(d).filter(s => isLight(d, s.label));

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
  if (control.type === "switch") return { control, value: wanted === "toggle" ? !control.on : wanted === true || wanted === "on" };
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

// The lights, plugs and switches of an area, or the lights of the whole home. A relay named after its lamp is a light
export function areaSends(d: Device, what: string, on: boolean, level?: number): Send[] {
  const all = groupSends(d, on ? "on" : "off", what === "switches" ? undefined : level);
  if (what === "lights") return isLight(d) ? all : all.filter(s => isLight(d, s.control.label));
  return (what === "switches" ? ["switch", "plug"] : ["light", "switch", "plug"]).includes(d.kind) || (what === "all" && all.some(s => isLight(d, s.control.label))) ? all : [];
}
