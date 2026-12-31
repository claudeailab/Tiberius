"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ListChecks, Pencil, Trash2 } from "lucide-react";
import { PageTop, TopButton } from "@/components/ui/page-top";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { RowsSkeleton } from "@/components/ui/skeleton";
import { AreaForm } from "@/components/location/AreaForm";
import { DeviceCards } from "@/components/integrations/DeviceGrid";
import { DevicePicker } from "@/components/integrations/DevicePicker";
import { DevicesUnread, type DeviceItem } from "@/components/integrations/device-ui";
import { readPage } from "@/lib/page-memory";
import { isNetworkClient, isOn } from "@/lib/integrations/state";
import type { IntegrationDevices } from "@/lib/integrations/types";
import { AREA_ICONS, areaIcon, deviceKey, type Area } from "@/lib/location/area-types";
import { areaDevices, useDeviceGroups } from "@/lib/use-device-groups";
import { useServerState } from "@/lib/use-server-state";
import { MoreMenu } from "@/components/ui/more-menu";

const failed = (msg: string) => toast.error(msg, { duration: 15000, closeButton: true });

// One room: its devices as cards in category order (they work in place, as on an integration's page); Devices chooses which
// devices are in it
export function AreaPage({ initial, areas, devices }: { initial: Area; areas: Area[]; devices: IntegrationDevices[] }) {
  const router = useRouter(), edit = useMay()("areas:edit");
  const [area, setArea] = useServerState(initial);
  const { groups, unread, read, change, updating } = useDeviceGroups(devices);
  const [editing, setEditing] = useState(false);
  const [forms, setForms] = useState(0);   // each opening of Edit starts from the saved name and icon
  const [choosing, setChoosing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = () => (window.history.length > 1 ? router.back() : router.push("/areas"));

  const { items, missing } = areaDevices(area.devices, groups ?? []);
  const count = groups ? items.length + missing.length : area.devices.length;
  const changed = (item: DeviceItem) => change(item.integration.id, item.device.id, () => item.device);

  async function choose() {
    setOpening(true);
    const ok = !!groups || await read();
    setOpening(false);
    if (ok) setChoosing(true); else failed("Couldn't read the devices");
  }
  const on = items.filter(x => isOn(x.device)).length;
  const offline = items.filter(x => !x.device.online).length;

  async function remove() {
    setBusy(true);
    const res = await fetch(`/api/location/areas/${area.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) await readPage("areas");
    setBusy(false);
    if (!res?.ok) { failed("Couldn't delete the area"); return; }
    toast.success(`Deleted ${area.name}`);
    router.push("/areas");
    router.refresh();
  }

  return (
    <>
      <PageTop title={area.name} back={back} leading={<span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-brand max-sm:hidden"><AreaIcon icon={area.icon} className="h-5 w-5" /></span>} actions={edit && <>
        <TopButton icon={ListChecks} label="Choose Devices" onClick={choose} loading={opening} />
        <MoreMenu of={area.name} items={[{ label: "Edit", icon: Pencil, onSelect: () => { setForms(n => n + 1); setEditing(true); } }, { label: "Delete", icon: Trash2, onSelect: () => setRemoving(true), bad: true }]} />
      </>}>
        {count} device{count === 1 ? "" : "s"}{on ? ` · ${on} on` : ""}{offline ? <> · <span className="whitespace-nowrap text-destructive">{offline} offline</span></> : null}{groups && missing.length ? <> · <span className="text-destructive">{missing.length} not answering</span></> : null}
      </PageTop>

      {unread ? <DevicesUnread onRetry={read} />
        : !groups ? <RowsSkeleton rows={4} boxed />
        : items.length ? <DeviceCards items={items} updating={updating} onChange={changed} />
        : <EmptyState icon={areaIcon(area.icon)} title={count ? "Its devices aren't answering" : "No devices here yet"} description={edit ? "Choose the devices in this room." : "They show here once they are put in this room."} action={edit && <Button onClick={choose} loading={opening}><ListChecks className="h-4 w-4 mr-1.5" />Choose Devices</Button>} />}

      <AreaForm key={forms} open={editing} onOpenChange={setEditing} editing={area} onSaved={({ name, icon }) => { setArea(a => ({ ...a, name, icon })); router.refresh(); }} />
      {choosing && groups && <AreaDevices area={area} areas={areas} groups={groups} missing={missing} onClose={() => setChoosing(false)} onSaved={devices => { setArea(a => ({ ...a, devices })); router.refresh(); }} />}

      <ConfirmDialog open={removing} onOpenChange={setRemoving} title={`Delete ${area.name}?`} description="Its devices stay as they are, in no area." action="Delete Area" busy={busy} onConfirm={remove} />
    </>
  );
}

// Which devices are in the room: one in another room says which (adding it moves it here)
function AreaDevices({ area, areas, groups, missing, onClose, onSaved }: { area: Area; areas: Area[]; groups: IntegrationDevices[]; missing: string[]; onClose: () => void; onSaved: (devices: string[]) => void }) {
  // Its devices that exist now, and those of an integration that doesn't answer (kept); one that is gone is dropped
  // No network clients, but those in the room already
  const all = useMemo(() => groups.flatMap(g => g.devices.map((device): DeviceItem => ({ integration: g.integration, device }))).filter(x => !isNetworkClient(x.device) || area.devices.includes(deviceKey(x.integration.id, x.device.id))), [groups, area.devices]);
  const known = new Map(all.map(x => [deviceKey(x.integration.id, x.device.id), x]));
  const [chosen, setChosen] = useState(() => area.devices.filter(k => known.has(k) || missing.includes(k)));
  const [busy, setBusy] = useState(false);
  const elsewhere = useMemo(() => new Map(areas.filter(a => a.id !== area.id).flatMap(a => a.devices.map(k => [k, a.name] as const))), [areas, area.id]);
  const silent = chosen.filter(k => !known.has(k)).length;

  async function save() {
    setBusy(true);
    const devices = chosen.map(k => ({ integrationId: Number(k.slice(0, k.indexOf(":"))), deviceId: k.slice(k.indexOf(":") + 1) }));
    const res = await fetch(`/api/location/areas/${area.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ devices }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { failed("Couldn't save the devices"); return; }
    onSaved(chosen);
    onClose();
  }

  return (
    <DevicePicker
      title={`Devices in ${area.name}`} inside={`In ${area.name}`} items={all} chosen={useMemo(() => new Set(chosen), [chosen])} areas={areas}
      hint="Press the devices that are in this room. One from another area moves here" about={silent ? `, ${silent} not answering` : undefined}
      note={key => { const from = elsewhere.get(key); return from && (chosen.includes(key) ? `Moves from ${from}` : `In ${from}`); }}
      onFlip={(x, on) => { const key = deviceKey(x.integration.id, x.device.id); setChosen(c => on ? [...c, key] : c.filter(k => k !== key)); }} onClose={onClose}
    >
      <Button variant="outline" onClick={onClose} className="max-lg:hidden">Cancel</Button>
      <Button onClick={save} loading={busy}>Save</Button>
    </DevicePicker>
  );
}

function AreaIcon({ icon, className }: { icon: string; className?: string }) {
  const Icon = AREA_ICONS[icon] ?? AREA_ICONS.house;
  return <Icon className={className} />;
}
