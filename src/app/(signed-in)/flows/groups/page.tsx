import { requireAccess } from "@/lib/auth";
import { flowCatalog } from "@/lib/automations/catalog";
import { groupUses } from "@/lib/automations/device-groups-store";
import { partName } from "@/lib/automations/flow-types";
import { pageWrapper } from "@/lib/ui-conventions";
import { GroupsPage } from "@/components/automations/GroupsPage";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireAccess("flows:edit");
  const [catalog, uses] = await Promise.all([flowCatalog(), groupUses()]), devices = new Map(catalog.devices.map(d => [d.ref, d]));
  const groups = catalog.groups.map(g => {
    const names = g.members.flatMap(m => { const d = devices.get(m.device); return d ? [m.key ? partName(d, m.key) : d.name] : []; }).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return { ...g, flows: uses[g.id] ?? [], devices: names, gone: g.members.length - names.length };
  });
  return <div className={pageWrapper}><GroupsPage groups={groups} /></div>;
}
