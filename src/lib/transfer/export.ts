import { inArray } from "drizzle-orm";
import { listDeviceGroups } from "@/lib/automations/device-groups-store";
import { listFlows } from "@/lib/automations/flows";
import { listScenes } from "@/lib/automations/scenes";
import { db } from "@/lib/db";
import { dashboard_images, users } from "@/lib/db/schema";
import { listDashboards } from "@/lib/dashboards/store";
import { COLS } from "@/lib/dashboards/types";
import { listFloorplans } from "@/lib/floorplan/store";
import { drawnImages } from "@/lib/floorplan/types";
import { loadAllDevices } from "@/lib/integrations";
import { isRest } from "@/lib/integrations/rest";
import { isSms } from "@/lib/integrations/smsto";
import { listIntegrations } from "@/lib/integrations/store";
import { listAreas } from "@/lib/location/areas";
import { listZones } from "@/lib/location/zones";
import { KINDS, REWRITE, VERSION, type Item, type Kind, type Taken, type To, type Uses } from "./file";

// Everything there is of each kind, as it goes into the file
export async function everything(): Promise<{ [K in Kind]: Item[K][] }> {
  const [zones, areas, scenes, groups, flows, dashboards, plans] = await Promise.all([listZones(), listAreas(), listScenes(), listDeviceGroups(), listFlows(), listDashboards(), listFloorplans()]);
  return {
    zones, areas: areas.map(({ id, name, icon, devices }) => ({ id, name, icon, devices })), scenes: scenes.map(({ id, name, icon, actions }) => ({ id, name, icon, actions })),
    groups,
    flows: flows.map(({ id, name, enabled, graph }) => ({ id, name, enabled, graph })),
    dashboards: dashboards.map(({ id, name, layout }) => ({ id, name, grid: COLS, ...layout })),
    floorplans: plans.map(({ id, name, imageId, ratio, items, home, sketch, drawing, undrawn }) => ({ id, name, imageId, ratio, items, home, sketch, drawing, undrawn })),
  };
}

// What the flows' cards name inside an integration: a REST service's requests, and who SMS.to has
export async function inIntegrations(): Promise<{ requests: Uses["requests"]; phones: Uses["phones"] }> {
  const all = await listIntegrations();
  return { requests: all.filter(isRest).flatMap(i => i.config.requests.map(r => ({ integration: i.id, id: r.id, name: r.name }))), phones: all.filter(isSms).flatMap(i => i.config.people.map(p => ({ id: `p:${p.id}`, name: p.name }))) };
}

// Who a person is in any Tiberius: the name they sign in with
export const signInName = (u: { username: string | null; email: string }) => u.username || u.email;

export async function exportFile(take: Taken) {
  const [all, groups, inside] = await Promise.all([everything(), loadAllDevices(), inIntegrations()]);
  const items = Object.fromEntries(KINDS.map(k => [k, (all[k] as { id: number }[]).filter(x => take[k].includes(x.id))])) as unknown as { [K in Kind]: Item[K][] };

  // What they use, noted while going through them; nothing is changed
  const used = { integrations: new Set<number>(), devices: new Map<string, Uses["devices"][number]>(), people: new Set<number>(), zones: new Set<number>(), areas: new Set<number>(), scenes: new Set<number>(), groups: new Set<number>(), flows: new Set<number>(), floorplans: new Set<number>(), images: new Set<number>(), requests: new Set<string>(), phones: new Set<string>() };
  const note = (set: Set<number>) => (id: number) => { set.add(id); return id; };
  const to: To = {
    device: (integrationId, deviceId, name) => {
      used.integrations.add(integrationId);
      const known = groups.find(g => g.integration.id === integrationId)?.devices.find(d => d.id === deviceId)?.name ?? name;
      if (known) used.devices.set(`${integrationId}:${deviceId}`, { integration: integrationId, id: deviceId, name: known });
      return { integrationId, deviceId };
    },
    request: (service, id) => { used.requests.add(`${service}:${id}`); return id; }, phone: id => { used.phones.add(id); return id; },
    integration: note(used.integrations), person: note(used.people), zone: note(used.zones), area: note(used.areas), scene: note(used.scenes), group: note(used.groups), flow: note(used.flows), plan: note(used.floorplans), image: note(used.images),
  };
  for (const k of KINDS) for (const item of items[k]) (REWRITE[k] as (x: unknown, to: To) => unknown)(item, to);
  for (const id of items.floorplans.flatMap(drawnImages)) used.images.delete(id);   // the home itself is in the file

  const names = (k: "zones" | "areas" | "scenes" | "groups" | "flows" | "floorplans") => all[k].filter(x => used[k].has(x.id)).map(({ id, name }) => ({ id, name }));
  const [who, images] = await Promise.all([
    used.people.size ? db.select().from(users).where(inArray(users.id, [...used.people])) : [],
    used.images.size ? db.select().from(dashboard_images).where(inArray(dashboard_images.id, [...used.images])) : [],
  ]);
  return {
    format: "tiberius", version: VERSION, exported: new Date().toISOString(), ...items,
    uses: {
      integrations: groups.filter(g => used.integrations.has(g.integration.id)).map(({ integration: { id, name, provider } }) => ({ id, name, provider })),
      requests: inside.requests.filter(r => used.requests.has(`${r.integration}:${r.id}`)), phones: inside.phones.filter(p => used.phones.has(p.id)),
      devices: [...used.devices.values()], people: who.map(u => ({ id: u.id, name: signInName(u) })),
      zones: names("zones"), areas: names("areas"), scenes: names("scenes"), groups: names("groups"), flows: names("flows"), floorplans: names("floorplans"),
    },
    images: images.map(i => ({ id: i.id, dashboard: Math.max(0, i.dashboardId), data: i.data })),
  };
}
