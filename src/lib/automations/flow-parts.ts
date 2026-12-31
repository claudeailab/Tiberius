import { flowCatalog } from "./catalog";
import { memberNames, settle, type DeviceGroup } from "./device-groups";
import { groupUses, listDeviceGroups } from "./device-groups-store";
import { listFlows } from "./flows";
import { allVariables } from "./memory";

// What flows share, each on a tab of its own beside them: Flows, Groups, Variables

export type FlowCounts = { flows: number; groups: number; variables: number };
export async function flowCounts(): Promise<FlowCounts> {
  const [flows, groups] = await Promise.all([listFlows(), listDeviceGroups()]);
  return { flows: flows.length, groups: groups.length, variables: (await allVariables(flows)).length };
}

export type GroupShown = DeviceGroup & { count: number; devices: string[]; flows: string[] };
export async function groupsShown(): Promise<GroupShown[]> {
  const [catalog, uses] = await Promise.all([flowCatalog(true), groupUses()]), devices = new Map(catalog.devices.map(d => [d.ref, d])), find = (ref: string) => devices.get(ref);
  return catalog.groups.map(g => ({ ...g, flows: uses[g.id] ?? [], count: settle(g.members, find).length, devices: memberNames(g.members, find) }));
}

export const variablesShown = async () => allVariables(await listFlows());
