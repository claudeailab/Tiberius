import { entitiesOf } from "@/lib/companion/entities";
import type { ControlValue } from "@/lib/integrations/control";
import { isLight, powerSwitchesOf } from "@/lib/integrations/state";
import type { Device, DeviceControl } from "@/lib/integrations/types";

// What is sent to one device when several are told at once: the devices of an area, of the whole home, or of a flow's own group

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

// The lights, plugs and switches of an area, or the lights of the whole home. A relay named after its lamp is a light
export function areaSends(d: Device, what: string, on: boolean): Send[] {
  const all = groupSends(d, on ? "on" : "off");
  if (what === "lights") return all.filter(s => isLight(d, s.control.label));
  return (what === "switches" ? ["switch", "plug"] : ["light", "switch", "plug"]).includes(d.kind) || (what === "all" && all.some(s => isLight(d, s.control.label))) ? all : [];
}
