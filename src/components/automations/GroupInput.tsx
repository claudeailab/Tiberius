"use client";

import { useMemo, useState } from "react";
import { ListChecks } from "lucide-react";
import { DevicePicker } from "@/components/integrations/DevicePicker";
import { Field, NumberInput, type Params } from "@/components/automations/card-inputs";
import { canSet } from "@/components/automations/flow-ui";
import { PickMenu } from "@/components/automations/PickMenu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { deviceValues, partName, type Catalog, type DeviceValue, type Part } from "@/lib/automations/flow-types";
import { isNetworkClient } from "@/lib/integrations/state";
import type { Device } from "@/lib/integrations/types";
import { deviceKey } from "@/lib/location/area-types";
import { useDeviceGroups } from "@/lib/use-device-groups";

// Several devices in one card: what a group is made of, for the cards that look at one and the card that sets one

// What the devices of a group have in common: each on or off, the same reading, the same setting
const POWER = "power", aboutOf = (v: DeviceValue) => v.power ? POWER : `${v.kind}:${v.label}`;
const BLINDS = (d: Pick<Device, "kind">) => d.kind === "cover";

function things(catalog: Catalog | null, fits: (v: DeviceValue) => boolean) {
  const found = new Map<string, { label: string; count: number }>();
  for (const d of catalog?.devices ?? []) if (!d.client) for (const about of new Set(d.values.filter(fits).map(aboutOf))) {
    const f = found.get(about) ?? { label: about === POWER ? "On or off" : d.values.find(v => aboutOf(v) === about)!.label, count: 0 };
    found.set(about, { ...f, count: f.count + 1 });
  }
  return [...found].map(([value, f]) => ({ value, label: f.label, note: `${f.count} device${f.count === 1 ? "" : "s"}`, first: value === POWER }));
}
const valueOf = (catalog: Catalog | null, x: Part | undefined) => x && catalog?.devices.find(d => d.ref === x.device)?.values.find(v => v.key === x.key);

const NameField = ({ params, set }: { params: Params; set: (p: Params) => void }) => (
  <Field label="Name" hint="Such as Evening lights."><Input aria-label="Name" value={String(params.name ?? "")} maxLength={100} onChange={e => set({ name: e.target.value })} /></Field>
);

// The chosen ones by name, and the button that opens the list. parts without a key are whole devices
function Members({ catalog, name, parts, fits, onChange }: { catalog: Catalog | null; name: unknown; parts: Part[]; fits: (d: Device, v: DeviceValue) => boolean; onChange: (parts: Part[]) => void }) {
  const [picking, setPicking] = useState(false);
  const names = parts.map(x => { const d = catalog?.devices.find(y => y.ref === x.device); return d ? partName(d, x.key) : "A device that isn't there now"; }).sort((a, b) => a.localeCompare(b));
  return (
    <Field label={parts.length ? `Devices (${parts.length})` : "Devices"}>
      <div className="flex flex-col items-start gap-2">
        {names.length > 0 && <p className="text-sm text-muted-foreground wrap-anywhere">{names.join(", ")}</p>}
        <Button variant="outline" onClick={() => setPicking(true)}><ListChecks className="mr-1.5 h-4 w-4" />Choose Devices</Button>
      </div>
      {picking && <Picking title={String(name ?? "").trim() || "this group"} parts={parts} fits={fits} onChange={onChange} onClose={() => setPicking(false)} />}
    </Field>
  );
}

// One row for each device, or for each of its lamps and sockets when it has several
function Picking({ title, parts, fits, onChange, onClose }: { title: string; parts: Part[]; fits: (d: Device, v: DeviceValue) => boolean; onChange: (parts: Part[]) => void; onClose: () => void }) {
  const { groups, unread } = useDeviceGroups();
  const rows = useMemo(() => unread ? [] : groups?.flatMap(g => g.devices.filter(d => !isNetworkClient(d)).flatMap(d => {
    const values = deviceValues(d);
    return values.filter(v => fits(d, v)).map(v => ({ integration: g.integration, device: { ...d, id: `${d.id} ${v.key}`, name: partName({ ...d, values }, v.key) }, part: { device: deviceKey(g.integration.id, d.id), key: v.key } }));
  })), [groups, unread, fits]);
  const same = (a: Part, b: Part) => a.device === b.device && a.key === b.key, keyOf = (x: { integration: { id: number }; device: { id: string } }) => deviceKey(x.integration.id, x.device.id);
  return (
    <DevicePicker title={`Devices in ${title}`} description="Press the devices this card is about." items={rows ?? null} chosen={new Set(rows?.filter(r => parts.some(x => same(x, r.part))).map(keyOf))} summary={`${parts.length} device${parts.length === 1 ? "" : "s"} in ${title}`}
      onFlip={(x, on) => { const part = rows!.find(r => keyOf(r) === keyOf(x))!.part; onChange(on ? [...parts, part] : parts.filter(p => !same(p, part))); }} onClose={onClose}>
      <Button onClick={onClose}>Done</Button>
    </DevicePicker>
  );
}

// What a group is made of when a card looks at it: the lights of a room or the home, or chosen devices and what of them.
// What it is compared with is asked as for a single device (CardSettings), about groupValue
const LAMP: DeviceValue = { key: "", label: "On or off", kind: "switch", value: null, power: true };
export const groupValue = (catalog: Catalog | null, p: Params): DeviceValue | undefined => p.lights !== undefined ? LAMP : valueOf(catalog, (p.parts as Part[] | undefined)?.[0]);

export function GroupCheck({ catalog, params, starts, set, first }: { catalog: Catalog | null; params: Params; starts: boolean; set: (p: Params) => void; first: (v?: DeviceValue) => string }) {
  const lights = params.lights !== undefined, parts = useMemo(() => (params.parts as Part[] | undefined) ?? [], [params.parts]);
  const [about, setAbout] = useState(() => { const v = valueOf(catalog, parts[0]); return v ? aboutOf(v) : undefined; });
  const fits = useMemo(() => (_: Device, v: DeviceValue) => aboutOf(v) === about, [about]);
  const pick = (chosen: string) => {
    const v = catalog?.devices.flatMap(d => d.values).find(x => aboutOf(x) === chosen);
    setAbout(chosen);
    set({ parts: undefined, other: undefined, op: v?.kind === "number" ? "above" : "is", value: v?.kind === "number" ? "" : first(v) });
  };
  return (
    <>
      <Field label="Devices of"><Segmented value={lights ? "lights" : "parts"} options={[{ value: "lights", label: "All lights" }, { value: "parts", label: "Chosen devices" }]}
        onChange={x => { if ((x === "lights") !== lights) { setAbout(undefined); set(x === "lights" ? { lights: 0, parts: undefined, name: undefined, other: undefined, op: "is", value: "on" } : { lights: undefined, parts: undefined, op: "is", value: "" }); } }} /></Field>
      {lights ? (
        <Field label="Area" hint="Also lights you add later.">
          <PickMenu label="Area" value={params.lights as number} items={[{ value: 0, label: "The whole home", first: true }, ...(catalog?.areas ?? []).map(a => ({ value: a.id, label: a.name }))]} onChange={x => set({ lights: x })} placeholder="Choose an area" />
        </Field>
      ) : (
        <>
          <NameField params={params} set={set} />
          <Field label="What of them"><PickMenu label="What of them" value={about} items={things(catalog, v => v.kind !== "button")} onChange={pick} placeholder="Choose" /></Field>
          {about && <Members catalog={catalog} name={params.name} parts={parts} fits={fits} onChange={next => set({ parts: next.length ? next : undefined })} />}
        </>
      )}
      <Field label="How many" hint={starts && params.match === "any" ? "Each one that becomes so starts it." : undefined}>
        <Segmented value={params.match as string} options={[{ value: "any", label: "Any" }, { value: "all", label: "All" }, { value: "none", label: "None" }]} onChange={match => set({ match })} />
      </Field>
    </>
  );
}

// A group that is set. Lamps, sockets and blinds are whole devices (`devices`), or single switches of one that has several
export function GroupInput({ catalog, params, set }: { catalog: Catalog | null; params: Params; set: (p: Params) => void }) {
  const act = String(params.do), kind = act === "set" ? "set" : act === "open" || act === "close" ? "covers" : "power";
  const parts = useMemo(() => (params.parts as Part[] | undefined) ?? [], [params.parts]), whole = (params.devices as string[] | undefined) ?? [];
  const [about, setAbout] = useState(() => { const v = kind === "set" ? valueOf(catalog, parts[0]) : undefined; return v ? aboutOf(v) : undefined; });
  const main = (ref: string) => catalog?.devices.find(d => d.ref === ref)?.values.filter(v => v.power).map(v => v.key) ?? [];
  const fits = useMemo(() => (d: Device, v: DeviceValue) => kind === "set" ? aboutOf(v) === about && canSet(v) : kind === "covers" ? BLINDS(d) && v.kind === "online" : !!v.power, [kind, about]);
  // A blind is a row by whether it is online: every one has that. What is kept is the device
  const shown: Part[] = kind === "covers" ? whole.map(device => ({ device, key: "online" })) : [...whole.flatMap(device => { const keys = main(device); return keys.length ? keys.map(key => ({ device, key })) : [{ device, key: "" }]; }), ...parts];
  const choose = (next: Part[]) => {
    if (kind === "set") return set({ parts: next.length ? next : undefined });
    if (kind === "covers") return set({ devices: next.map(x => x.device) });
    // All of a device's switches are the device
    const full = [...new Set(next.map(x => x.device))].filter(ref => main(ref).every(key => next.some(x => x.device === ref && x.key === key))), rest = next.filter(x => !full.includes(x.device));
    set({ devices: full, parts: rest.length ? rest : undefined });
  };
  const value = valueOf(catalog, parts[0]);
  return (
    <>
      <NameField params={params} set={set} />
      <Field label="Kind"><Segmented value={kind} options={[{ value: "power", label: "On or off" }, { value: "covers", label: "Blinds" }, { value: "set", label: "A setting" }]}
        onChange={x => { if (x !== kind) { setAbout(undefined); set({ do: x === "covers" ? "close" : x === "set" ? "set" : "off", devices: x === "set" ? undefined : [], parts: undefined, level: undefined, value: undefined, other: undefined }); } }} /></Field>
      {kind === "set" ? (
        <Field label="Setting"><PickMenu label="Setting" value={about} items={things(catalog, v => canSet(v) && !v.power)} placeholder="Choose"
          onChange={x => { const v = catalog?.devices.flatMap(d => d.values).find(y => aboutOf(y) === x); setAbout(x); set({ parts: undefined, other: undefined, value: v?.kind === "switch" ? true : v?.kind === "option" ? v.options?.[0]?.value : undefined }); }} /></Field>
      ) : (
        <Field label="Do">
          <Segmented value={act} options={kind === "covers" ? [{ value: "open", label: "Open" }, { value: "close", label: "Close" }] : [{ value: "on", label: "On" }, { value: "off", label: "Off" }, { value: "toggle", label: "On or off" }]}
            onChange={x => set({ do: x, ...(x === "on" ? {} : { level: undefined }) })} />
        </Field>
      )}
      {act === "on" && <Field label="Brightness (%)" hint="Empty: as it was."><NumberInput label="Brightness" whole optional min={1} max={100} value={params.level as number | undefined} onChange={level => set({ level })} /></Field>}
      {(kind !== "set" || about) && <Members catalog={catalog} name={params.name} parts={shown} fits={fits} onChange={choose} />}
      {kind === "set" && value?.kind === "switch" && <Field label="Turn"><Segmented value={params.value === false ? "off" : "on"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} onChange={x => set({ value: x === "on" })} /></Field>}
      {kind === "set" && value?.kind === "option" && <Field label="Option"><PickMenu label="Option" value={params.value as string | undefined} items={value.options ?? []} onChange={x => set({ value: x })} placeholder="Choose" /></Field>}
      {kind === "set" && value?.kind === "number" && !params.other && (
        <Field label={`Value${value.unit ? ` (${value.unit})` : ""}`} hint={value.min !== undefined ? `From ${value.min} to ${value.max}` : undefined}><NumberInput key={parts[0]?.device} label="Value" min={value.min} max={value.max} value={params.value as number | undefined} onChange={n => set({ value: n })} /></Field>
      )}
    </>
  );
}
