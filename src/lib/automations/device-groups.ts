import { z } from "zod";
import { isLight } from "@/lib/integrations/state";
import type { DeviceKind } from "@/lib/integrations/types";
import { partName, type Also, type CardType, type Catalog, type DeviceValue, type Part } from "./flow-types";
import { meaningOf, means, nameOf } from "./meanings";

// Groups of devices (Configure → Groups): a name and whichever devices the person puts in it, of any kind. A flow's card names the
// group and what of it is looked at or set (`of`); which value that is on each device is worked out when it is needed, so a
// device put in later is in every flow at once. Shared by the server and the pages (no Node imports)

const deviceRef = z.string().regex(/^\d+:.{1,100}$/);
// key: only this lamp or socket of a device that has several, or the relay or lamp in a device that is something else; "self": that device without them
const member = z.object({ device: deviceRef, key: z.string().min(1).max(100).optional() });
export type Member = z.infer<typeof member>;
export const groupInput = z.object({ name: z.string().trim().min(1, "Give the group a name").max(100), members: z.array(member).min(1, "Choose at least one device").max(200) });
export interface DeviceGroup { id: number; name: string; members: Member[] }

// Devices of a group that Tiberius doesn't know now, after the names of the others
export const notThere = (n: number): string[] => n > 0 ? [n === 1 ? "1 device that isn't there now" : `${n} devices that aren't there now`] : [];

type Seen = { kind: DeviceKind; values: DeviceValue[] };
type Look = (ref: string) => Seen | undefined;

// A relay or lamp in a device that is something else (a wall display, a camera, a sensor: partsOf) is a member of its own, and the
// device without them another. Named whole, in a group from before: what it was turned on and off by, and itself. A display is
// only its relay then: its screen was never what a group was made for
export const SELF = "self";
export function settle(members: Member[], look: Look): Member[] {
  const all = members.flatMap((m): Member[] => {
    const d = m.key ? undefined : look(m.device), parts = d?.values.filter(v => v.part) ?? [];
    if (!d || !parts.length) return [m];
    const own = parts.filter(v => v.own).map(v => ({ device: m.device, key: v.key }));
    return d.kind === "display" && own.length ? own : [...own, { device: m.device, key: SELF }];
  });
  return all.filter((m, n) => all.findIndex(x => x.device === m.device && x.key === m.key) === n);
}
// Whether a value of its device is a member's: one lamp of several has the rest of the device too, a part hasn't
const isPart = (m: Member, d: Seen | undefined) => !!m.key && !!d?.values.some(v => v.part && v.key === m.key);
const owns = (m: Member, d: Seen, v: DeviceValue) => !m.key || v.key === m.key || v.kind === "online" || (m.key === SELF ? !v.part : !v.power && !isPart(m, d));
export const memberName = (d: { name: string } & Seen, m: Member) => m.key && m.key !== SELF ? partName(d, m.key) : d.name;
export function memberNames(members: Member[], find: (ref: string) => ({ name: string } & Seen) | undefined): string[] {
  const all = settle(members, find), names = all.flatMap(m => { const d = find(m.device); return d ? [memberName(d, m)] : []; }).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return [...names, ...notThere(all.length - names.length)];
}

// What a value is about, the same on every device that has it: on and off; what it tells, whatever its maker calls it (meanings.ts);
// or, for what can be set, its name
export const POWER = "power";
type About = Pick<DeviceValue, "power" | "kind" | "label" | "options" | "scale" | "same">;
const told = (v: About) => v.kind === "text" || (v.kind === "number" && v.scale === undefined);
export const aboutOf = (v: About) => v.power ? POWER : told(v) ? meaningOf(v).key : nameOf(v);
// A card from before v0.1.329 has a value's own name ("text:Window"): it goes on looking at those of that name alone
const isAbout = (v: About, about: unknown) => aboutOf(v) === about || (!v.power && (nameOf(v) === about || (told(v) && means(v, String(about)))));

// A card's settings as if its devices were written on it: what runs, checks and describes groups only knows these. A device that
// can't be read stays in, without a value, so that it isn't silently left out
export function expandGroup(p: Record<string, unknown>, groups: DeviceGroup[], look: Look): Record<string, unknown> {
  if (p.group === undefined) return p;
  const { group, of, also, ...rest } = p, g = groups.find(x => x.id === group);
  if (!g) return { ...rest, gone: true, name: "A removed group", parts: [] };
  const act = p.do as string | undefined, name = g.name, members = settle(g.members, look);
  if (act === "back") { const some = members.filter(m => m.key && m.key !== SELF).map(m => ({ device: m.device, key: m.key! })); return { ...rest, name, devices: members.filter(m => !m.key || m.key === SELF).map(m => m.device), ...(some.length ? { parts: some } : {}) }; }
  if (act === "open" || act === "close") return { ...rest, name, devices: [...new Set(members.filter(m => !isPart(m, look(m.device))).map(m => m.device))].filter(ref => (look(ref)?.kind ?? "cover") === "cover") };
  const parts = (about: unknown) => members.flatMap((m): Part[] => {
    const d = look(m.device);
    if (!d) return [{ device: m.device, key: m.key ?? "?" }];
    return d.values.filter(v => isAbout(v, about) && owns(m, d, v)).map(v => ({ device: m.device, key: v.key }));
  });
  if (act && act !== "set") {
    const whole = members.filter(m => !m.key && (look(m.device)?.values.some(v => v.power) ?? true)).map(m => m.device), some = parts(POWER).filter(x => !whole.includes(x.device));
    return { ...rest, name, devices: whole, ...(some.length ? { parts: some } : {}) };
  }
  const same = (x: Part, y: Part) => x.device === y.device && x.key === y.key && x.also === y.also;
  // A device that can't be read is there once, by what the card looks at first
  const more = ((also as Also[] | undefined) ?? []).flatMap((a, n) => parts(a.of).filter(x => look(x.device)).map(x => ({ ...x, also: n, op: a.op, value: a.value ?? "" })));
  const all = [...parts(of), ...more];
  return { ...rest, name, parts: all.filter((x, n) => all.findIndex(y => same(x, y)) === n) };
}

// Of a group, only what was found by a look at one (this or another), or what started the flow. A lamp of several that was
// found is meant alone; anything else that was found (a door, a temperature) means its device
export function onlyFound(members: Member[], found: Part[], look: Look): Member[] {
  const all = settle(members, look).flatMap((m): Member[] => {
    const d = look(m.device), powers = d?.values.filter(v => v.power).map(v => v.key) ?? [], keys = found.filter(f => f.device === m.device).map(f => f.key), lit = keys.filter(k => powers.includes(k));
    if (m.key && m.key !== SELF) return keys.includes(m.key) || (keys.length > 0 && !lit.length) ? [m] : [];
    if (!keys.length) return [];
    const mine = m.key === SELF ? lit.filter(k => !d?.values.some(v => v.key === k && v.part)) : lit;
    if (lit.length && !mine.length) return [];
    return mine.length && powers.length > 1 ? mine.map(key => ({ device: m.device, key })) : [m];
  });
  return all.filter((m, n) => all.findIndex(x => x.device === m.device && x.key === m.key) === n);
}

export const lookIn = (c: Catalog | null): Look => ref => c?.devices.find(d => d.ref === ref);
export const expandedCard = <C extends { type: CardType; params: Record<string, unknown> }>(c: C, catalog: Catalog | null): C => c.params.group === undefined || !catalog ? c : { ...c, params: expandGroup(c.params, catalog.groups, lookIn(catalog)) };

// What the devices of a group have, those most of them have first: what a card can look at or set. now: what the card has, also if it
// is a sensor's own name
export interface Common { about: string; label: string; count: number; value: DeviceValue }
export function commonOf(members: Member[], look: Look, fits: (v: DeviceValue) => boolean, now?: unknown): Common[] {
  const found = new Map<string, Common & { main: number }>();
  const all = settle(members, look);
  for (const ref of new Set(all.map(m => m.device))) {
    const d = look(ref), mine = d?.values.filter(v => fits(v) && all.some(m => m.device === ref && owns(m, d, v))) ?? [];
    for (const about of new Set([...mine.map(aboutOf), ...mine.filter(v => isAbout(v, now)).map(() => String(now))])) {
      const value = mine.find(v => isAbout(v, about))!, was = found.get(about);
      found.set(about, { about, label: about === POWER ? "On or off" : about === aboutOf(value) && told(value) ? meaningOf(value).label : value.label, value: was?.value ?? value, count: (was?.count ?? 0) + 1, main: (was?.main ?? 0) + Number(!!value.main) });
    }
  }
  // The card's own name for what has more names now is one of two; where it finds the same devices it is the same thing
  const own = found.get(String(now)), wide = own && [...found.values()].find(x => x !== own && x.about === aboutOf(own.value));
  if (own && wide && wide.count === own.count) { found.delete(wide.about); own.label = wide.label; }
  return [...found.values()].sort((a, b) => b.main - a.main || b.count - a.count || a.label.localeCompare(b.label));
}

// The devices written on a card before there were groups, to make a group of them. lights: those of an area, or of the home (0)
export function writtenOn(p: Record<string, unknown>, c: Catalog): Member[] {
  if (p.lights !== undefined) {
    const area = c.areas.find(a => a.id === p.lights)?.name;
    return c.devices.filter(d => !d.client && (!p.lights || d.area === area)).flatMap(d => {
      const all = d.values.filter(v => v.power), lit = all.filter(v => isLight(d, v));
      return !lit.length ? [] : lit.length === all.length ? [{ device: d.ref }] : lit.map(v => ({ device: d.ref, key: v.key }));
    });
  }
  const whole = (p.devices as string[] | undefined) ?? [], parts = ((p.parts as Part[] | undefined) ?? []).map(x => {
    const power = c.devices.find(d => d.ref === x.device)?.values.filter(v => v.power) ?? [];
    return (power.length > 1 || power[0]?.part) && power.some(v => v.key === x.key) ? { device: x.device, key: x.key } : { device: x.device };
  });
  const all: Member[] = [...whole.map(device => ({ device })), ...parts];
  return all.filter((m, n) => all.findIndex(x => x.device === m.device && x.key === m.key) === n);
}
