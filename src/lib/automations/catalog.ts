import { devicesAsKnown, loadAllDevices } from "@/lib/integrations";
import { connectedAis } from "@/lib/integrations/ai";
import { isRest } from "@/lib/integrations/rest";
import { isSms } from "@/lib/integrations/smsto";
import { listIntegrations } from "@/lib/integrations/store";
import { aiName } from "@/lib/integrations/types";
import { clientState, isNetworkClient } from "@/lib/integrations/state";
import { listAreas } from "@/lib/location/areas";
import { listPeople } from "@/lib/location/people";
import { listZones } from "@/lib/location/zones";
import { recipients } from "@/lib/notifications/push";
import { listDeviceGroups } from "./device-groups-store";
import { deviceValues, variablesIn, type Catalog } from "./flow-types";
import { listFlows } from "./flows";
import { variable } from "./memory";
import { listScenes } from "./scenes";

// Everything a flow can use, for the editor and for the AI that builds flows. known: the devices as last known, none is waited for
export async function flowCatalog(known = false): Promise<Catalog> {
  const [all, deviceGroups, scenes, areas, flows, zones, people, ais, told, integrations] = await Promise.all([known ? devicesAsKnown() : loadAllDevices(), listDeviceGroups(), listScenes(), listAreas(), listFlows(), listZones(), listPeople(), connectedAis(), recipients(), listIntegrations()]);
  return {
    devices: all.flatMap(g => g.devices.map(d => ({
      ref: `${g.integration.id}:${d.id}`, name: d.name, integration: g.integration.name, kind: d.kind, online: d.online, values: deviceValues(d),
      area: areas.find(a => a.devices.includes(`${g.integration.id}:${d.id}`))?.name,
      ...(isNetworkClient(d) ? { client: clientState(d) } : {}),
    }))),
    groups: deviceGroups,
    scenes: scenes.map(s => ({ id: s.id, name: s.name })),
    areas: areas.map(a => ({ id: a.id, name: a.name })),
    flows: flows.map(f => ({ id: f.id, name: f.name })),
    zones: zones.map(z => ({ id: z.id, name: z.name })),
    people: people.map(p => ({ id: p.id, name: p.name })),
    recipients: told,
    brokers: all.filter(g => g.integration.provider === "mqtt").map(g => ({ id: g.integration.id, name: g.integration.name })),
    services: integrations.filter(isRest).map(i => ({ id: i.id, name: i.name, url: i.config.url, requests: i.config.requests.map(r => ({ id: r.id, name: r.name })) })),
    sms: integrations.find(isSms)?.config.people.map(p => ({ id: `p:${p.id}`, name: p.name })) ?? null,
    ais: ais.map(a => ({ id: a.id, name: aiName(a, ais) })),
    variables: await Promise.all(variablesIn(flows.flatMap(f => f.graph.cards)).map(async v => ({ ...v, value: await variable(v.name) ?? "" }))),
    home: zones.some(z => z.home),
    unread: all.filter(g => g.error).map(g => g.integration.id),
  };
}
