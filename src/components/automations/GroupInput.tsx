"use client";

import { useState } from "react";
import { ListChecks } from "lucide-react";
import { DevicePicker } from "@/components/integrations/DevicePicker";
import { Field, NumberInput, type Params } from "@/components/automations/card-inputs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import type { Catalog } from "@/lib/automations/flow-types";
import { isNetworkClient, powerSwitchesOf } from "@/lib/integrations/state";
import { deviceKey } from "@/lib/location/area-types";
import { useDeviceGroups } from "@/lib/use-device-groups";

// A group of devices in one card: which ones, and what they all do. Blinds open and close, everything else turns on and off, so
// only those that can are offered
export function GroupInput({ catalog, params, set }: { catalog: Catalog | null; params: Params; set: (p: Params) => void }) {
  const [picking, setPicking] = useState(false);
  const chosen = (params.devices as string[] | undefined) ?? [], act = String(params.do), covers = act === "open" || act === "close";
  const names = chosen.map(ref => catalog?.devices.find(d => d.ref === ref)?.name ?? "A device that isn't there now").sort((a, b) => a.localeCompare(b));
  const title = String(params.name ?? "").trim() || "this group";
  return (
    <>
      <Field label="Name" hint="Such as Evening lights."><Input aria-label="Name" value={String(params.name ?? "")} maxLength={100} onChange={e => set({ name: e.target.value })} /></Field>
      <Field label="Kind"><Segmented value={covers ? "covers" : "power"} options={[{ value: "power", label: "Lights and switches" }, { value: "covers", label: "Blinds" }]} onChange={x => { if ((x === "covers") !== covers) set({ do: x === "covers" ? "close" : "off", devices: [], level: undefined }); }} /></Field>
      <Field label="Do">
        <Segmented value={act} options={covers ? [{ value: "open", label: "Open" }, { value: "close", label: "Close" }] : [{ value: "on", label: "On" }, { value: "off", label: "Off" }, { value: "toggle", label: "On or off" }]}
          onChange={x => set({ do: x, ...(x === "on" ? {} : { level: undefined }) })} />
      </Field>
      {act === "on" && <Field label="Brightness (%)" hint="Empty: as it was."><NumberInput label="Brightness" whole min={1} max={100} value={params.level as number | undefined} onChange={level => set({ level })} /></Field>}
      <Field label={chosen.length ? `Devices (${chosen.length})` : "Devices"}>
        <div className="flex flex-col items-start gap-2">
          {names.length > 0 && <p className="text-sm text-muted-foreground wrap-anywhere">{names.join(", ")}</p>}
          <Button variant="outline" onClick={() => setPicking(true)}><ListChecks className="mr-1.5 h-4 w-4" />Choose Devices</Button>
        </div>
      </Field>
      {picking && <Picking title={title} covers={covers} chosen={chosen} onChange={devices => set({ devices })} onClose={() => setPicking(false)} />}
    </>
  );
}

function Picking({ title, covers, chosen, onChange, onClose }: { title: string; covers: boolean; chosen: string[]; onChange: (refs: string[]) => void; onClose: () => void }) {
  const { groups, unread } = useDeviceGroups();
  const items = unread ? [] : groups?.flatMap(g => g.devices.filter(d => !isNetworkClient(d) && (covers ? d.kind === "cover" : powerSwitchesOf(d).length > 0)).map(device => ({ integration: g.integration, device })));
  return (
    <DevicePicker title={`Devices in ${title}`} description="Press the devices this card controls." items={items ?? null} chosen={new Set(chosen)} summary={`${chosen.length} device${chosen.length === 1 ? "" : "s"} in ${title}`}
      onFlip={(x, on) => { const key = deviceKey(x.integration.id, x.device.id); onChange(on ? [...chosen, key] : chosen.filter(k => k !== key)); }} onClose={onClose}>
      <Button onClick={onClose}>Done</Button>
    </DevicePicker>
  );
}
