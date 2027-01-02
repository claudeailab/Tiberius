"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { BACK, Field, NumberInput, OnlyFound, SetHow, ValueFrom, ValueInput, type Params } from "@/components/automations/card-inputs";
import { canSet } from "@/components/automations/flow-ui";
import { GroupDialog } from "@/components/automations/GroupDialog";
import { PickMenu, type PickItem } from "@/components/automations/PickMenu";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { POWER, aboutOf, commonOf, lookIn, memberNames, writtenOn, type Common, type DeviceGroup, type Member } from "@/lib/automations/device-groups";
import { MAX_ALSO, isSum, type Also, type Catalog, type DeviceValue, type Other, type Part } from "@/lib/automations/flow-types";

// The cards about a group: which one, then what of its devices. Only what those devices have is offered

const LAMP: DeviceValue = { key: "", label: "On or off", kind: "switch", value: null, power: true };
const checked = (v: DeviceValue) => v.kind !== "button", settable = (v: DeviceValue) => canSet(v) && !v.power;
const groupOf = (catalog: Catalog | null, p: Params) => catalog?.groups.find(g => g.id === p.group);
const written = (p: Params) => p.group === undefined && (p.lights !== undefined || !!p.parts || !!(p.devices as string[] | undefined)?.length);
const writtenAbout = (catalog: Catalog | null, p: Params) => {
  if (p.lights !== undefined) return POWER;
  const x = (p.parts as Part[] | undefined)?.[0], v = x && catalog?.devices.find(d => d.ref === x.device)?.values.find(y => y.key === x.key);
  return v && aboutOf(v);
};
const CLEAR = { name: undefined, parts: undefined, devices: undefined, lights: undefined };

// What "is", "above"… of a card is about: a value as the group's devices have it
export function groupValue(catalog: Catalog | null, p: Params): DeviceValue | undefined {
  if (p.lights !== undefined) return LAMP;
  if (p.group === undefined) { const x = (p.parts as Part[] | undefined)?.[0]; return x && catalog?.devices.find(d => d.ref === x.device)?.values.find(v => v.key === x.key); }
  const g = groupOf(catalog, p);
  return g && commonOf(g.members, lookIn(catalog), checked, p.of).find(c => c.about === p.of)?.value;
}

// What else of the group the card looks at, each with the value it has there
export const alsoOf = (catalog: Catalog | null, p: Params) => ((p.also as Also[] | undefined) ?? []).map(a => ({ ...a, v: groupValue(catalog, { ...p, of: a.of }) }));

const namesOf = (catalog: Catalog | null, members: Member[]) => memberNames(members, ref => catalog?.devices.find(d => d.ref === ref)).join(", ");

// The group, its devices by name, and the window to make one or to change it. An older card has its devices written on it:
// they can be made a group
function GroupPick({ catalog, params, onGroup, onPick }: { catalog: Catalog | null; params: Params; onGroup: (g: DeviceGroup) => void; onPick: (g: DeviceGroup) => void }) {
  const [open, setOpen] = useState<{ group?: DeviceGroup; start?: Omit<DeviceGroup, "id"> } | null>(null);
  const group = groupOf(catalog, params), groups = catalog?.groups ?? [], old = catalog && written(params) ? writtenOn(params, catalog) : null;
  const fresh = (name = "") => setOpen({ start: old ? { name: String(params.name ?? name), members: old } : { name, members: [] } });
  const members = group?.members ?? old;
  return (
    <Field label="Group">
      {groups.length > 0 && <PickMenu label="Group" value={params.group as number | undefined} placeholder={old ? "Only in this card" : "Choose a group"} onChange={id => onPick(groups.find(g => g.id === id)!)}
        items={groups.map(g => ({ value: g.id, label: g.name, note: `${g.members.length} device${g.members.length === 1 ? "" : "s"}` }))} other={{ label: "Add a group…", typed: "Add group", onChoose: fresh }} />}
      {members && members.length > 0 && <p className="text-sm text-muted-foreground wrap-anywhere">{namesOf(catalog, members)}</p>}
      {group ? <Button variant="outline" className="self-start" onClick={() => setOpen({ group })}><Pencil className="mr-1.5 h-4 w-4" />Change the Group</Button>
        : old ? <Button variant="outline" className="self-start" onClick={() => fresh()}><Plus className="mr-1.5 h-4 w-4" />Save as a Group</Button>
        : catalog && !groups.length && <><Button className="self-start" onClick={() => fresh()}><Plus className="mr-1.5 h-4 w-4" />Add Group</Button><p className="text-xs text-muted-foreground">A name and any of your devices. Once made, every flow can use it.</p></>}
      {open && <GroupDialog {...open} onSaved={g => { onGroup(g); if (g.id !== params.group) onPick(g); }} onClose={() => setOpen(null)} />}
    </Field>
  );
}

const share = (c: Common, g: DeviceGroup) => { const all = new Set(g.members.map(m => m.device)).size; return c.count < all ? `${c.count} of ${all} devices` : undefined; };

export function GroupCheck({ catalog, params, starts, onGroup, set, first }: { catalog: Catalog | null; params: Params; starts: boolean; onGroup: (g: DeviceGroup) => void; set: (p: Params) => void; first: (v?: DeviceValue) => string }) {
  const group = groupOf(catalog, params), have = group ? commonOf(group.members, lookIn(catalog), checked, params.of) : [];
  const about = (c: Common | undefined): Params => ({ of: c?.about, other: undefined, op: c?.value.kind === "number" ? "above" : "is", value: c?.value.kind === "number" ? "" : first(c?.value), been: undefined, ...(isSum(params.match) && c?.value.kind !== "number" ? { match: "any" } : {}) });
  // Another group keeps what is asked of it, where its devices have that too
  const pick = (g: DeviceGroup) => {
    const now = params.of ?? writtenAbout(catalog, params), there = commonOf(g.members, lookIn(catalog), checked, now);
    const also = (params.also as Also[] | undefined)?.filter(a => commonOf(g.members, lookIn(catalog), checked, a.of).some(c => c.about === a.of));
    set({ ...CLEAR, group: g.id, also: also?.length ? also : undefined, ...(there.some(c => c.about === now) ? { of: now } : about(there[0])) });
  };
  // Only one of them that starts a flow can be a change; an average is of one thing
  const alsoFor = (match: string) => { const all = params.also as Also[] | undefined; return { also: !all || isSum(match) ? undefined : match === "any" ? all : all.map(a => a.op === "changes" ? { ...a, op: "is" as const, value: first(groupValue(catalog, { ...params, of: a.of })) } : a) }; };
  return (
    <>
      <GroupPick catalog={catalog} params={params} onGroup={onGroup} onPick={pick} />
      {group && <Field label="What to check"><PickMenu label="What to check" value={params.of as string | undefined} items={have.map(c => ({ value: c.about, label: c.label, note: share(c, group), first: c.about === POWER }))} onChange={x => set(about(have.find(c => c.about === x)))} placeholder="Choose" /></Field>}
      {(group || written(params)) && (
        <Field label="How many" hint={starts && params.match === "any" ? "Each one that becomes so starts it." : undefined}>
          <PickMenu label="How many" value={params.match as string} placeholder="Choose" onChange={match => set({ match, ...alsoFor(match), least: match === "least" ? 2 : undefined, ...(isSum(match) ? { been: undefined, ...(params.op === "above" || params.op === "below" ? {} : { op: "above", value: "" }) } : params.op === "changes" && match !== "any" ? about(have.find(c => c.about === params.of)) : {}) })}
            items={[{ value: "any", label: "Any of them" }, { value: "all", label: "All of them" }, { value: "none", label: "None of them" }, { value: "least", label: "At least so many" }, ...(groupValue(catalog, params)?.kind === "number" ? [{ value: "average", label: "Their average" }, { value: "total", label: "Their total" }] : [])]} />
          {params.match === "least" && <NumberInput label="At least" whole min={1} max={200} value={params.least as number | undefined} onChange={least => set({ least })} />}
        </Field>
      )}
    </>
  );
}

// The other things a card looks at in the same devices: one that opens, one that is switched on, one that notices movement
export function GroupAlso({ catalog, params, starts, set, first }: { catalog: Catalog | null; params: Params; starts: boolean; set: (p: Params) => void; first: (v?: DeviceValue) => string }) {
  const group = groupOf(catalog, params), all = (params.also as Also[] | undefined) ?? [], save = (also: Also[]) => set({ also: also.length ? also : undefined, ...(also.some(a => a.op === "changes") ? { stays: undefined } : {}) });
  if (!group || isSum(params.match)) return null;
  const have = (now?: string) => commonOf(group.members, lookIn(catalog), checked, now), used = [params.of, ...all.map(a => a.of)], free = have().find(c => !used.includes(c.about));
  const fresh = (c?: Common): Also => ({ of: c?.about ?? "", op: c?.value.kind === "number" ? "above" : "is", value: c?.value.kind === "number" ? "" : first(c?.value) });
  const put = (n: number, patch: Partial<Also>) => save(all.map((a, i) => i === n ? { ...a, ...patch } : a)), word = params.match === "all" ? "And" : "Or";
  return (
    <>
      {all.map((a, n) => {
        const there = have(a.of), v = there.find(c => c.about === a.of)?.value;
        return (
          <div key={n} role="group" aria-label={`${word} ${n + 1}`} className="flex flex-col gap-3 rounded-lg border border-edge p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{word}</span>
              <Button variant="ghost" size="icon" className="text-destructive" onClick={() => save(all.filter((_, i) => i !== n))} aria-label={`Remove ${v ? there.find(c => c.about === a.of)!.label : "this"}`} title="Remove"><Trash2 className="h-4 w-4" /></Button>
            </div>
            <Field label="What to check"><PickMenu label="What to check" value={a.of} placeholder="Choose" onChange={of => save(all.map((x, i) => i === n ? fresh(there.find(c => c.about === of)) : x))} items={there.map(c => ({ value: c.about, label: c.label, note: share(c, group), first: c.about === POWER }))} /></Field>
            {v && <Field label="Condition"><PickMenu label="Condition" value={a.op as string} placeholder="Choose" onChange={op => put(n, { op: op as Also["op"], value: op === "changes" ? undefined : a.value || first(v) })}
              items={[...(starts && params.match === "any" ? [{ value: "changes", label: "Changes" }] : []), { value: "is", label: "Is" }, { value: "is_not", label: "Is not" }, ...(v.kind === "number" ? [{ value: "above", label: "Above" }, { value: "below", label: "Below" }] : [])]} /></Field>}
            {v && a.op !== "changes" && <Field label="Value"><ValueInput key={a.of} v={v} op={a.op} value={a.value} said={{}} onChange={value => put(n, { value: String(value) })} /></Field>}
          </div>
        );
      })}
      {free && all.length < MAX_ALSO && <Button variant="outline" className="self-start" onClick={() => save([...all, fresh(free)])}><Plus className="mr-1.5 h-4 w-4" />{word} Something Else</Button>}
    </>
  );
}

const ACTS = { on: "Turn on", off: "Turn off", toggle: "Turn on or off", open: "Open", close: "Close", back: "Put back as before" };

export function GroupInput({ catalog, params, onGroup, set }: { catalog: Catalog | null; params: Params; onGroup: (g: DeviceGroup) => void; set: (p: Params) => void }) {
  const look = lookIn(catalog), group = groupOf(catalog, params), members = group?.members ?? (catalog && written(params) ? writtenOn(params, catalog) : []);
  const settings = commonOf(members, look, settable), about = params.do === "set" ? params.of ?? writtenAbout(catalog, params) : undefined, value = settings.find(c => c.about === about)?.value;
  const actsOf = (ms: Member[]): (keyof typeof ACTS)[] => [
    ...(commonOf(ms, look, v => !!v.power).length ? ["on", "off", "toggle"] as const : []),
    ...(ms.some(m => look(m.device)?.kind === "cover") ? ["open", "close"] as const : []),
    ...(commonOf(ms, look, settable).length || commonOf(ms, look, v => !!v.power).length ? ["back"] as const : []),
  ];
  const items: PickItem<string>[] = [
    ...actsOf(members).map(a => ({ value: a as string, label: ACTS[a], first: true })),
    ...(group ? settings : []).map(c => ({ value: `set ${c.about}`, label: c.value.kind === "button" ? `Press ${c.label}` : `Set ${c.label}`, note: group && share(c, group) })),
  ];
  const act = (x: string, from = settings): Params => {
    const of = x.startsWith("set ") ? x.slice(4) : undefined, v = from.find(c => c.about === of)?.value;
    return { do: of ? "set" : x, of, level: undefined, other: undefined, by: undefined, value: v?.kind === "switch" ? true : v?.kind === "option" ? v.options?.[0]?.value : undefined };
  };
  const pick = (g: DeviceGroup) => {
    const there = commonOf(g.members, look, settable), acts = actsOf(g.members), kept = params.do === "set" ? there.some(c => c.about === about) : acts.some(a => a === params.do);
    set({ ...CLEAR, group: g.id, ...(kept ? { of: about } : { do: undefined, of: undefined, level: undefined, value: undefined, other: undefined, by: undefined }) });
  };
  return (
    <>
      <GroupPick catalog={catalog} params={params} onGroup={onGroup} onPick={pick} />
      {(group || (members.length > 0 && params.do !== "set")) && (
        <Field label="Do" hint={!items.length ? <span className="text-destructive">These devices only tell something: there is nothing to turn on or set.</span> : params.do === "back" ? BACK : undefined}>
          <PickMenu label="Do" value={params.do === undefined ? undefined : params.do === "set" ? `set ${about}` : String(params.do)} items={items} onChange={x => set(act(x))} placeholder="Choose what they do" />
        </Field>
      )}
      {group && params.do !== undefined && <OnlyFound params={params} set={set} />}
      {params.do === "on" && <Field label="Brightness (%)" hint="Leave empty to keep the last brightness."><NumberInput label="Brightness" whole optional min={1} max={100} value={params.level as number | undefined} onChange={level => set({ level })} /></Field>}
      {value?.kind === "switch" && <Field label="Turn"><Segmented value={params.value === false ? "off" : "on"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} onChange={x => set({ value: x === "on" })} /></Field>}
      {value?.kind === "option" && <Field label="Option"><PickMenu label="Option" value={params.value as string | undefined} items={value.options ?? []} onChange={x => set({ value: x })} placeholder="Choose" /></Field>}
      {value?.kind === "number" && (
        <SetHow key={String(about)} params={params} set={set} unit={value.unit}><ValueFrom catalog={catalog} other={params.other as Other | undefined} number onChange={other => set({ other })}>
          <Field label={`Value${value.unit ? ` (${value.unit})` : ""}`} hint={value.min !== undefined ? `From ${value.min} to ${value.max}` : undefined}><NumberInput label="Value" min={value.min} max={value.max} value={params.value as number | undefined} onChange={n => set({ value: n })} /></Field>
        </ValueFrom></SetHow>
      )}
    </>
  );
}
