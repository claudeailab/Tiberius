// Shared by the server and the page (no Node imports): the file of Configuration → Settings → Backup. Readable JSON: the zones, areas,
// scenes, device groups, flows, dashboards and floorplans as they are saved, with their own numbers, and under "uses" the name of everything those
// numbers stand for, so that another Tiberius can find its own. Never a password, key or token.
import { z } from "zod";
import { areaInput } from "@/lib/location/area-types";
import { zoneInput } from "@/lib/location/zone-types";
import { groupInput } from "@/lib/automations/device-groups";
import { flowInput, type FlowGraph, type Other, type Part, type TextValue } from "@/lib/automations/flow-types";
import { sceneInput } from "@/lib/automations/scene-input";
import type { SceneAction } from "@/lib/automations/scene-types";
import { floorplan, planName, type Floorplan } from "@/lib/floorplan/types";
import { REST_DEVICE } from "@/lib/integrations/rest-types";
import { PEOPLE, gridLayout, type Card, type EntityRef } from "@/lib/dashboards/types";

export const KINDS = ["zones", "areas", "scenes", "groups", "flows", "dashboards", "floorplans"] as const;   // in the order they are imported
export type Kind = (typeof KINDS)[number];
export const KIND_NAMES: Record<Kind, string> = { zones: "Zones", areas: "Areas", scenes: "Scenes", groups: "Device groups", flows: "Flows", dashboards: "Dashboards", floorplans: "Floorplans" };
export type Taken = Record<Kind, number[]>;

const id = z.number().int().positive();
const named = z.array(z.object({ id, name: z.string().max(255) })).max(2000).default([]);

// Each thing is read by itself: one that is wrong doesn't spoil the file
export const ITEMS = {
  zones: zoneInput.extend({ id }),
  areas: areaInput.extend({ id, devices: z.array(z.string().regex(/^\d+:.{1,100}$/)).max(2000) }),
  scenes: sceneInput.extend({ id }),
  groups: groupInput.extend({ id }),
  flows: flowInput.extend({ id }),
  dashboards: gridLayout.extend({ id, name: z.string().trim().min(1).max(100) }),
  floorplans: floorplan.extend({ id, name: planName }),
} satisfies Record<Kind, z.ZodType>;

export const usesSchema = z.object({
  integrations: z.array(z.object({ id, name: z.string().max(255), provider: z.string().max(32) })).max(500).default([]),
  devices: z.array(z.object({ integration: id, id: z.string().min(1).max(100), name: z.string().max(255) })).max(10_000).default([]),
  requests: z.array(z.object({ integration: id, id: z.string().max(12), name: z.string().max(100) })).max(2000).default([]),   // of REST services
  phones: z.array(z.object({ id: z.string().max(20), name: z.string().max(100) })).max(500).default([]),                        // who gets text messages, without their numbers
  people: named, zones: named, areas: named, scenes: named, groups: named, flows: named, floorplans: named,
});
export type Uses = z.infer<typeof usesSchema>;

const list = z.array(z.unknown()).max(2000).default([]);
export const fileSchema = z.object({
  format: z.literal("tiberius"), version: z.number().int().positive(), exported: z.string().max(40).optional(),
  uses: usesSchema.prefault({}),
  zones: list, areas: list, scenes: list, groups: list, flows: list, dashboards: list, floorplans: list,
  images: z.array(z.object({ id, dashboard: z.number().int().nonnegative(), data: z.string().max(8_000_000) })).max(500).default([]),   // the pictures on dashboards (base64); dashboard 0: on a floorplan, but not what is drawn from its home (drawnImages)
});
export const VERSION = 1;

export interface Item {
  zones: z.infer<typeof ITEMS.zones>;
  areas: z.infer<typeof ITEMS.areas>;
  scenes: z.infer<typeof ITEMS.scenes>;
  groups: z.infer<typeof ITEMS.groups>;
  flows: Omit<z.infer<typeof ITEMS.flows>, "graph"> & { graph: FlowGraph };
  dashboards: z.infer<typeof ITEMS.dashboards>;
  floorplans: z.infer<typeof ITEMS.floorplans>;
}

// Everything an item refers to, one by one: what `to` answers takes its place
export interface To {
  device: (integrationId: number, deviceId: string, name?: string) => { integrationId: number; deviceId: string };
  integration: (id: number) => number;
  request: (service: number, id: string) => string;
  phone: (id: string) => string;
  person: (id: number) => number;
  zone: (id: number) => number;
  area: (id: number) => number;
  scene: (id: number) => number;
  group: (id: number) => number;
  flow: (id: number) => number;
  plan: (id: number) => number;
  image: (id: number) => number | undefined;
}

// A control's key belongs to the device's maker and is the same everywhere, but a REST service's request has an id of this installation
const control = <K extends string | undefined>(integration: number, device: string, k: K, to: To): K => {
  const [, what, request] = device === REST_DEVICE && k ? /^(request|answer):(.+)$/.exec(k) ?? [] : [];
  return request ? `${what}:${to.request(integration, request)}` as K : k;
};
const entity = (r: EntityRef, to: To): EntityRef => r.integrationId === PEOPLE ? { ...r, deviceId: String(to.person(Number(r.deviceId))) } : { ...r, ...to.device(r.integrationId, r.deviceId), ...(r.control ? { control: control(r.integrationId, r.deviceId, r.control, to) } : {}), ...(r.reading ? { reading: control(r.integrationId, r.deviceId, r.reading, to) } : {}) };
const key = (k: string, to: To) => { const at = k.indexOf(":"), d = to.device(Number(k.slice(0, at)), k.slice(at + 1)); return `${d.integrationId}:${d.deviceId}`; };
// A card's device with one of its values
const keyed = <V extends { device?: string; key?: string }>(v: V, to: To): V => {
  if (!v.device) return v;
  const at = v.device.indexOf(":");
  return { ...v, device: key(v.device, to), ...(v.key ? { key: control(Number(v.device.slice(0, at)), v.device.slice(at + 1), v.key, to) } : {}) };
};

function rewriteCard(c: Card, to: To): Card {
  return {
    ...c,
    ...(c.entity ? { entity: entity(c.entity, to) } : {}), ...(c.current ? { current: entity(c.current, to) } : {}), ...(c.graphOf ? { graphOf: entity(c.graphOf, to) } : {}),
    ...(c.entities ? { entities: c.entities.map(r => entity(r, to)) } : {}), ...(c.badges ? { badges: c.badges.map(b => ({ ...b, entity: entity(b.entity, to) })) } : {}),
    ...(c.sceneId ? { sceneId: to.scene(c.sceneId) } : {}), ...(c.planId ? { planId: to.plan(c.planId) } : {}), ...(c.imageId ? { imageId: to.image(c.imageId) } : {}),
  };
}

function rewriteParams({ type, params: p }: FlowGraph["cards"][number], to: To) {
  const next: Record<string, unknown> = typeof p.device === "string" ? keyed(p as { device: string; key?: string }, to) : { ...p };
  if (Array.isArray(p.devices)) next.devices = (p.devices as string[]).map(k => key(k, to));
  for (const k of ["speakers", "see"]) if (Array.isArray(p[k])) next[k] = (p[k] as string[]).map(x => key(x, to));
  if (Array.isArray(p.parts)) next.parts = (p.parts as Part[]).map(x => keyed(x, to));
  if (p.other) next.other = keyed(p.other as Other, to);
  if (p.lights) next.lights = to.area(Number(p.lights));         // 0: the whole home
  if (Array.isArray(p.values)) next.values = (p.values as TextValue[]).map(v => keyed(v, to));
  if (typeof p.broker === "number") next.broker = to.integration(p.broker);
  if (typeof p.service === "number") { next.service = to.integration(p.service); if (typeof p.request === "string") next.request = to.request(p.service, p.request); }
  if (type === "sms" && Array.isArray(p.to)) next.to = (p.to as string[]).map(x => x.startsWith("p:") ? to.phone(x) : x);
  if (p.person) next.person = to.person(Number(p.person));   // 0: anyone
  if (p.zone) next.zone = to.zone(Number(p.zone));
  if (p.area) next.area = to.area(Number(p.area));               // 0: the whole home
  if (p.scene) next.scene = to.scene(Number(p.scene));
  if (p.group) next.group = to.group(Number(p.group));
  if (p.flow) next.flow = to.flow(Number(p.flow));           // 0: this flow
  if (p.ai) next.ai = 0;                                     // an AI is signed in on each installation: the first account there
  return next;
}

export const REWRITE: { [K in Kind]: (item: Item[K], to: To) => Item[K] } = {
  zones: z => z,
  areas: (a, to) => ({ ...a, devices: a.devices.map(k => key(k, to)) }),
  scenes: (s, to) => ({ ...s, actions: s.actions.map((x: SceneAction) => ({ ...x, ...to.device(x.integrationId, x.deviceId, x.deviceName), key: control(x.integrationId, x.deviceId, x.key, to) })) }),
  groups: (g, to) => ({ ...g, members: g.members.map(m => keyed(m, to)) }),
  flows: (f, to) => ({ ...f, graph: { ...f.graph, cards: f.graph.cards.map(c => ({ ...c, params: rewriteParams(c, to) })) } }),
  dashboards: (d, to) => ({ ...d, pages: d.pages.map(p => ({ ...p, cards: p.cards.map(c => rewriteCard(c, to)) })) }),
  floorplans: (p, to) => ({
    ...p, imageId: p.imageId && (to.image(p.imageId) ?? null), sketch: p.sketch && to.image(p.sketch),
    items: p.items.map(i => ({ ...i, ...(i.entity ? { entity: entity(i.entity, to) } : {}), ...(i.sceneId ? { sceneId: to.scene(i.sceneId) } : {}), ...(typeof i.light === "number" ? { light: to.image(i.light) } : {}), ...(i.drawn ? { drawn: to.image(i.drawn) } : {}) })),
  }),
};

// What an import did. off: flows turned off, as something they use isn't here. undrawn: homes whose pictures the page draws now, with the lamps that had one
export interface Imported { imported: number; replaced: number; off: string[]; undrawn: { id: number; name: string; version: string; plan: Floorplan; lamps: string[] }[] }

// What the page shows before an import. there: one with that name is here already; lost: things it uses that aren't here
export interface PreviewItem { id: number; name: string; there: boolean; lost: string[] }
export interface Preview {
  exported?: string;
  items: Record<Kind, PreviewItem[]>;
  integrations: { name: string; provider: string }[];   // used by the file, not here
  bad: string[];                                         // couldn't be read
}
