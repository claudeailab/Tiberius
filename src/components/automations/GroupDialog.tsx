"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DevicePicker } from "@/components/integrations/DevicePicker";
import type { DeviceItem } from "@/components/integrations/device-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SELF, settle, type DeviceGroup, type Member } from "@/lib/automations/device-groups";
import { deviceValues, partName } from "@/lib/automations/flow-types";
import { isLight, isNetworkClient, partsOf } from "@/lib/integrations/state";
import type { Device } from "@/lib/integrations/types";
import { deviceKey } from "@/lib/location/area-types";
import { useDeviceGroups } from "@/lib/use-device-groups";

type Row = DeviceItem & { member: Member };
const same = (a: Member, b: Member) => a.device === b.device && a.key === b.key;
const keyOf = (x: DeviceItem) => deviceKey(x.integration.id, x.device.id);

// A group of devices: its name, and any devices there are. One that has several lamps or sockets is a row for each; all of
// them are the whole device. A relay or lamp in a device that is something else (partsOf) is a row, and that device without it another. start: what a new one begins with
export function GroupDialog({ group, start, onSaved, onClose }: { group?: DeviceGroup; start?: Omit<DeviceGroup, "id">; onSaved: (g: DeviceGroup) => void; onClose: () => void }) {
  const { groups, unread } = useDeviceGroups();
  const [name, setName] = useState(group?.name ?? start?.name ?? "");
  const [picked, setPicked] = useState<Member[]>(group?.members ?? start?.members ?? []);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const all = groups?.flatMap(g => g.devices.flatMap((d): Row[] => {
      const device = deviceKey(g.integration.id, d.id), values = deviceValues(d), parts = values.filter(v => v.part), several = values.filter(v => v.power && !v.part);
      const row = (key: string, more: Partial<Device>): Row => ({ integration: g.integration, device: { ...d, ...more, id: `${d.id} ${key}` }, member: { device, key } });
      // A row says what it does itself, not the whole device
      const named = (v: (typeof values)[number]) => ({ name: partName({ ...d, values }, v.key), controls: d.controls.filter(c => c.key === v.key), readings: d.readings.filter(r => r.key === v.key), power: undefined });
      return parts.length ? [...parts.map(v => row(v.key, { ...named(v), kind: isLight(d, v) ? "light" : "switch" })), row(SELF, { controls: d.controls.filter(c => !parts.some(v => v.key === c.key)) })]
        : several.length > 1 ? several.map(v => row(v.key, named(v))) : [{ integration: g.integration, device: d, member: { device } }];
    }));
    return all ?? (unread ? [] : null);
  }, [groups, unread]);
  const hosts = useMemo(() => new Map(groups?.flatMap(g => g.devices.filter(d => partsOf(d).length).map(d => [deviceKey(g.integration.id, d.id), { name: d.name, kind: d.kind, values: deviceValues(d) }] as const))), [groups]);   // devices with a relay or lamp in them
  const settled = (all: Member[]) => settle(all, ref => hosts.get(ref)), members = settled(picked);
  // Which device a relay or lamp is in, and which row is that device without it
  const about = (key: string) => {
    const r = rows?.find(x => keyOf(x) === key), d = r?.member.key ? hosts.get(r.member.device) : undefined;
    return d && (r!.member.key === SELF ? `Without ${new Intl.ListFormat("en").format(d.values.filter(v => v.part).map(v => v.label))}` : r!.device.name.startsWith(d.name) ? undefined : `Part of ${d.name}`);
  };
  // A member that was removed from Tiberius can still be taken out here
  const lost = useMemo(() => rows && groups ? (group?.members ?? []).filter(m => !rows.some(r => r.member.device === m.device)).map((member): Row => ({
    integration: { ...(groups[0]?.integration ?? {}), id: 0, name: "Removed" } as Row["integration"], device: { id: `${member.device} ${member.key ?? ""}`, name: "A device that isn't there now", kind: "other", online: false, readings: [], controls: [] } as unknown as Device, member,
  })) : [], [rows, groups, group]);
  const mine = (r: Row) => members.some(m => m.device === r.member.device && (!m.key || !r.member.key || m.key === r.member.key));
  const shown = useMemo(() => rows && [...rows.filter(r => !isNetworkClient(r.device)), ...lost], [rows, lost]), clients = useMemo(() => rows?.filter(r => isNetworkClient(r.device)), [rows]);
  const deviceOf = useMemo(() => { const of = new Map(rows?.map(r => [keyOf(r), r.member.device])); return (key: string) => of.get(key) ?? key; }, [rows]);

  function put(items: DeviceItem[], on: boolean) {
    const every = [...rows ?? [], ...lost], keys = new Set(items.map(keyOf)), flipped = every.filter(r => keys.has(keyOf(r)));
    setPicked(now => {
      let next = settled(now);
      for (const r of flipped) {
        const all = every.filter(x => x.member.device === r.member.device).map(x => x.member);
        const had = next.filter(m => m.device === r.member.device), parts = had.some(m => !m.key) ? all : had;
        const has = on ? [...parts.filter(m => !same(m, r.member)), r.member] : parts.filter(m => !same(m, r.member));
        next = [...next.filter(m => m.device !== r.member.device), ...(has.length && has.length === all.length && !all.some(m => m.key === SELF) ? [{ device: r.member.device }] : has)];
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

  const chosen = new Set([...shown ?? [], ...clients ?? []].filter(mine).map(keyOf));
  return (
    <DevicePicker title={group ? `Edit ${group.name}` : "Add Group"} inside="In this group" items={shown} more={clients} chosen={chosen} deviceOf={deviceOf}
      note={about} top={<Input value={name} maxLength={100} onChange={e => setName(e.target.value)} aria-label="Name of the group" placeholder="Name, such as Evening lights" />}
      hint={chosen.size && !name.trim() ? "Give the group a name to save it" : undefined}
      onFlip={(x, on) => put([x], on)} onAll={put} onClose={onClose}>
      <Button variant="outline" onClick={onClose} className="max-lg:hidden">Cancel</Button>
      <Button onClick={save} loading={busy} disabled={!name.trim() || !members.length}>Save</Button>
    </DevicePicker>
  );
}
