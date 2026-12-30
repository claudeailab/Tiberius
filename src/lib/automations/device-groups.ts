import { z } from "zod";
import { isLight } from "@/lib/integrations/state";
import type { DeviceKind } from "@/lib/integrations/types";
import type { CardType, Catalog, DeviceValue, Part } from "./flow-types";

// Groups of devices (Flows → Groups): a name and whichever devices the person puts in it, of any kind. A flow's card names the
// group and what of it is looked at or set (`of`); which value that is on each device is worked out when it is needed, so a
// device put in later is in every flow at once. Shared by the server and the pages (no Node imports)

const deviceRef = z.string().regex(/^\d+:.{1,100}$/);
// key: only this lamp or socket of a device that has several
const member = z.object({ device: deviceRef, key: z.string().min(1).max(100).optional() });
export type Member = z.infer<typeof member>;
export const groupInput = z.object({ name: z.string().trim().min(1, "Give the group a name").max(100), members: z.array(member).min(1, "Choose at least one device").max(200) });
export interface DeviceGroup { id: number; name: string; members: Member[] }

// Devices of a group that Tiberius doesn't know now, after the names of the others
export const notThere = (n: number): string[] => n > 0 ? [n === 1 ? "1 device that isn't there now" : `${n} devices that aren't there now`] : [];

type Seen = { kind: DeviceKind; values: DeviceValue[] };
type Look = (ref: string) => Seen | undefined;

// What a value is about, the same on every device that has it: on and off, or its name
export const POWER = "power";
export const aboutOf = (v: Pick<DeviceValue, "power" | "kind" | "label">) => v.power ? POWER : `${v.kind}:${v.label}`;

// A card's settings as if its devices were written on it: what runs, checks and describes groups only knows these. A device that
// can't be read stays in, without a value, so that it isn't silently left out
export function expandGroup(p: Record<string, unknown>, groups: DeviceGroup[], look: Look): Record<string, unknown> {
  if (p.group === undefined) return p;
  const { group, of, ...rest } = p, g = groups.find(x => x.id === group);
  if (!g) return { ...rest, gone: true, name: "A removed group", parts: [] };
  const act = p.do as string | undefined, name = g.name;
  if (act === "open" || act === "close") return { ...rest, name, devices: [...new Set(g.members.map(m => m.device))].filter(ref => (look(ref)?.kind ?? "cover") === "cover") };
  const parts = (about: unknown) => g.members.flatMap((m): Part[] => {
    const d = look(m.device);
    if (!d) return [{ device: m.device, key: m.key ?? "?" }];
    return d.values.filter(v => aboutOf(v) === about && (!m.key || about !== POWER || v.key === m.key)).map(v => ({ device: m.device, key: v.key }));
  });
  if (act && act !== "set") {
    const whole = g.members.filter(m => !m.key && (look(m.device)?.values.some(v => v.power) ?? true)).map(m => m.device), some = parts(POWER).filter(x => !whole.includes(x.device));
    return { ...rest, name, devices: whole, ...(some.length ? { parts: some } : {}) };
  }
  const all = parts(of);
  return { ...rest, name, parts: all.filter((x, n) => all.findIndex(y => y.device === x.device && y.key === x.key) === n) };
}
export const lookIn = (c: Catalog | null): Look => ref => c?.devices.find(d => d.ref === ref);
export const expandedCard = <C extends { type: CardType; params: Record<string, unknown> }>(c: C, catalog: Catalog | null): C => c.params.group === undefined || !catalog ? c : { ...c, params: expandGroup(c.params, catalog.groups, lookIn(catalog)) };

// What the devices of a group have, those most of them have first: what a card can look at or set
export interface Common { about: string; label: string; count: number; value: DeviceValue }
export function commonOf(members: Member[], look: Look, fits: (v: DeviceValue) => boolean): Common[] {
  const found = new Map<string, Common & { main: number }>();
  for (const ref of new Set(members.map(m => m.device))) {
    const mine = look(ref)?.values.filter(fits) ?? [];
    for (const about of new Set(mine.map(aboutOf))) {
      const value = mine.find(v => aboutOf(v) === about)!, was = found.get(about);
      found.set(about, { about, label: about === POWER ? "On or off" : value.label, value: was?.value ?? value, count: (was?.count ?? 0) + 1, main: (was?.main ?? 0) + Number(!!value.main) });
    }
  }
  return [...found.values()].sort((a, b) => b.main - a.main || b.count - a.count || a.label.localeCompare(b.label));
}

// The devices written on a card before there were groups, to make a group of them. lights: those of an area, or of the home (0)
export function writtenOn(p: Record<string, unknown>, c: Catalog): Member[] {
  if (p.lights !== undefined) {
    const area = c.areas.find(a => a.id === p.lights)?.name;
    return c.devices.filter(d => !d.client && (!p.lights || d.area === area)).flatMap(d => {
      const all = d.values.filter(v => v.power), lit = all.filter(v => isLight(d, v.label));
      return !lit.length ? [] : lit.length === all.length ? [{ device: d.ref }] : lit.map(v => ({ device: d.ref, key: v.key }));
    });
  }
  const whole = (p.devices as string[] | undefined) ?? [], parts = ((p.parts as Part[] | undefined) ?? []).map(x => {
    const power = c.devices.find(d => d.ref === x.device)?.values.filter(v => v.power) ?? [];
    return power.length > 1 && power.some(v => v.key === x.key) ? { device: x.device, key: x.key } : { device: x.device };
  });
  const all: Member[] = [...whole.map(device => ({ device })), ...parts];
  return all.filter((m, n) => all.findIndex(x => x.device === m.device && x.key === m.key) === n);
}
