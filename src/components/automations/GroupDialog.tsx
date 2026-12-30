"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DevicePicker } from "@/components/integrations/DevicePicker";
import type { DeviceItem } from "@/components/integrations/device-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DeviceGroup, Member } from "@/lib/automations/device-groups";
import { deviceValues, partName } from "@/lib/automations/flow-types";
import { isNetworkClient } from "@/lib/integrations/state";
import type { Device } from "@/lib/integrations/types";
import { deviceKey } from "@/lib/location/area-types";
import { useDeviceGroups } from "@/lib/use-device-groups";

type Row = DeviceItem & { member: Member };
const same = (a: Member, b: Member) => a.device === b.device && a.key === b.key;
const keyOf = (x: DeviceItem) => deviceKey(x.integration.id, x.device.id);

// A group of devices: its name, and any devices there are. One that has several lamps or sockets is a row for each; all of
// them are the whole device. start: what a new one begins with
export function GroupDialog({ group, start, onSaved, onClose }: { group?: DeviceGroup; start?: Omit<DeviceGroup, "id">; onSaved: (g: DeviceGroup) => void; onClose: () => void }) {
  const { groups, unread } = useDeviceGroups();
  const [name, setName] = useState(group?.name ?? start?.name ?? "");
  const [members, setMembers] = useState<Member[]>(group?.members ?? start?.members ?? []);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const all = groups?.flatMap(g => g.devices.flatMap((d): Row[] => {
      const device = deviceKey(g.integration.id, d.id), values = deviceValues(d), several = values.filter(v => v.power && partName({ ...d, values }, v.key) !== d.name);
      return several.length < 2 ? [{ integration: g.integration, device: d, member: { device } }]
        : several.map(v => ({ integration: g.integration, device: { ...d, id: `${d.id} ${v.key}`, name: partName({ ...d, values }, v.key) }, member: { device, key: v.key } }));
    }));
    return all ?? (unread ? [] : null);
  }, [groups, unread]);
  // A member that was removed from Tiberius can still be taken out here
  const lost = useMemo(() => rows && groups ? (group?.members ?? []).filter(m => !rows.some(r => r.member.device === m.device)).map((member): Row => ({
    integration: { ...(groups[0]?.integration ?? {}), id: 0, name: "Removed" } as Row["integration"], device: { id: `${member.device} ${member.key ?? ""}`, name: "A device that isn't there now", kind: "other", online: false, readings: [], controls: [] } as unknown as Device, member,
  })) : [], [rows, groups, group]);
  const mine = (r: Row) => members.some(m => m.device === r.member.device && (!m.key || !r.member.key || m.key === r.member.key));
  const shown = rows && [...rows.filter(r => !isNetworkClient(r.device)), ...lost], clients = rows?.filter(r => isNetworkClient(r.device));

  function put(items: DeviceItem[], on: boolean) {
    const every = [...rows ?? [], ...lost], keys = new Set(items.map(keyOf)), flipped = every.filter(r => keys.has(keyOf(r)));
    setMembers(now => {
      let next = now;
      for (const r of flipped) {
        const all = every.filter(x => x.member.device === r.member.device).map(x => x.member);
        const had = next.filter(m => m.device === r.member.device), parts = had.some(m => !m.key) ? all : had;
        const has = on ? [...parts.filter(m => !same(m, r.member)), r.member] : parts.filter(m => !same(m, r.member));
        next = [...next.filter(m => m.device !== r.member.device), ...(has.length && has.length === all.length ? [{ device: r.member.device }] : has)];
      }
      return next;
    });
  }

  async function save() {
    setBusy(true);
    const body = { name: name.trim(), members };
    const res = await fetch(`/api/automations/groups${group ? `/${group.id}` : ""}`, { method: group ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = await res?.json().catch(() => null) as { id?: number; error?: string } | null;
    setBusy(false);
    if (!res?.ok || !json?.id) { toast.error(json?.error ?? "Couldn't save the group", { duration: 15000, closeButton: true }); return; }
    onSaved({ id: json.id, ...body });
    onClose();
  }

  const chosen = new Set([...shown ?? [], ...clients ?? []].filter(mine).map(keyOf)), count = `${chosen.size} device${chosen.size === 1 ? "" : "s"}`;
  return (
    <DevicePicker title={group ? `Edit ${group.name}` : "Add Group"} description="Give it a name, then press every device that belongs to it." items={shown} more={clients} chosen={chosen}
      top={<Input value={name} maxLength={100} onChange={e => setName(e.target.value)} aria-label="Name of the group" placeholder="Name, such as Evening lights" />}
      summary={!name.trim() ? chosen.size ? `${count}. Give the group a name` : "Give the group a name" : chosen.size ? count : "Press at least one device"}
      onFlip={(x, on) => put([x], on)} onAll={put} onClose={onClose}>
      <Button variant="outline" onClick={onClose}>Cancel</Button>
      <Button onClick={save} loading={busy} disabled={!name.trim() || !members.length}>Save</Button>
    </DevicePicker>
  );
}
