import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { device_groups, flows } from "@/lib/db/schema";
import { SELF, groupInput, type DeviceGroup } from "./device-groups";
import type { FlowCard } from "./flow-types";

function membersOf(json: string): DeviceGroup["members"] {
  // "screen": what v0.1.320 called a display without its relay
  try { return groupInput.shape.members.parse(JSON.parse(json)).map(m => m.key === "screen" ? { ...m, key: SELF } : m); } catch { return []; }
}

export async function listDeviceGroups(): Promise<DeviceGroup[]> {
  return (await db.select().from(device_groups).orderBy(asc(device_groups.name))).map(r => ({ id: r.id, name: r.name, members: membersOf(r.members) }));
}

export async function saveDeviceGroup(id: number | null, g: Omit<DeviceGroup, "id">): Promise<number | null> {
  import("./meanings-ai").then(m => m.learnMeanings());   // it may have a device nobody has seen before
  const row = { name: g.name, members: JSON.stringify(g.members) };
  if (id === null) return (await db.insert(device_groups).values(row))[0].insertId;
  if (!(await db.select({ id: device_groups.id }).from(device_groups).where(eq(device_groups.id, id))).length) return null;
  await db.update(device_groups).set(row).where(eq(device_groups.id, id));
  return id;
}

// The names of the flows with a card about it, by group
export async function groupUses(): Promise<Record<number, string[]>> {
  const uses: Record<number, string[]> = {};
  for (const f of await db.select({ name: flows.name, graph: flows.graph }).from(flows).orderBy(asc(flows.name))) {
    let cards: FlowCard[] = [];
    try { cards = (JSON.parse(f.graph) as { cards: FlowCard[] }).cards; } catch { /* an empty flow */ }
    for (const id of new Set(cards.flatMap(c => typeof c.params?.group === "number" ? [c.params.group] : []))) (uses[id] ??= []).push(f.name);
  }
  return uses;
}

export const deleteDeviceGroup = (id: number) => db.delete(device_groups).where(eq(device_groups.id, id));
