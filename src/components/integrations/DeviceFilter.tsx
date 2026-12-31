"use client";

import { useMemo, useState } from "react";
import { House, LayoutGrid, Unplug } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ICONS } from "@/components/dashboards/icons";
import type { EntityOption } from "@/lib/dashboards/entities";
import { wanted, WANTS, type Row } from "@/lib/dashboards/find";
import { PROVIDER_ICONS } from "@/lib/integrations/icons";
import { areaIcon, type Area } from "@/lib/location/area-types";
import { cn } from "@/lib/utils";

export interface Found { x: Row; first: EntityOption[] }   // first: its values that were asked for
export interface Choice { key: string; name: string; Icon: React.ElementType; count?: number }

const isFrom = (x: Row, key: string) => key === "all" || String(x.entry.integration.id) === key;

// The devices of a kind (WANTS), an area and an integration together, wherever devices are chosen. roomOf: a row's device,
// when the row is only a part of it. A menu counts what choosing each would leave
export function useDeviceFilter(all: Row[], areas: Area[], roomOf?: (key: string) => string) {
  const [kind, setKind] = useState("all"), [area, setArea] = useState("all"), [from, setFrom] = useState("all");
  const areaOf = useMemo(() => {
    const of = new Map(areas.flatMap(a => a.devices.map(k => [k, a] as const)));
    return new Map(all.flatMap(x => { const a = of.get(roomOf?.(x.key) ?? x.key); return a ? [[x.key, a] as const] : []; }));
  }, [all, areas, roomOf]);
  const inArea = useMemo(() => (x: Row, key: string) => key === "all" || String(areaOf.get(x.key)?.id ?? "none") === key, [areaOf]);
  const here = useMemo(() => all.filter(x => inArea(x, area) && isFrom(x, from)), [all, inArea, area, from]);
  const wants = useMemo(() => WANTS.map(w => ({ w, any: all.some(x => wanted(x, w)), found: here.flatMap((x): Found[] => { const first = wanted(x, w); return first ? [{ x, first }] : []; }) })).filter(g => g.any), [all, here]);
  const menus = useMemo(() => {
    const want = WANTS.find(w => w.key === kind), some = all.filter(x => !want || wanted(x, want));
    const count = (list: Choice[], is: (x: Row, key: string) => boolean, rows: Row[]): Choice[] => list.map(c => ({ ...c, count: rows.filter(x => is(x, c.key)).length }));
    const used = areas.filter(a => all.some(x => areaOf.get(x.key) === a));
    return {
      kinds: [{ key: "all", name: "All kinds", Icon: LayoutGrid, count: here.length }, ...wants.map(({ w, found }) => ({ key: w.key, name: w.name, Icon: ICONS[w.icon] as React.ElementType, count: found.length }))] as Choice[],
      areas: count([{ key: "all", name: "All areas", Icon: House }, ...used.map(a => ({ key: String(a.id), name: a.name, Icon: areaIcon(a.icon) as React.ElementType })), ...(used.length && all.some(x => !areaOf.has(x.key)) ? [{ key: "none", name: "No area", Icon: areaIcon("") as React.ElementType }] : [])], inArea, some.filter(x => isFrom(x, from))),
      from: count([{ key: "all", name: "All integrations", Icon: Unplug }, ...[...new Map(all.map(x => [x.entry.integration.id, x.entry.integration])).values()].sort((a, b) => a.name.localeCompare(b.name)).map(i => ({ key: String(i.id), name: i.name, Icon: PROVIDER_ICONS[i.provider] as React.ElementType }))], isFrom, some.filter(x => inArea(x, area))),
    };
  }, [all, areas, areaOf, inArea, here, wants, kind, area, from]);
  const found = useMemo((): Found[] => wants.find(g => g.w.key === kind)?.found ?? here.map(x => ({ x, first: [] })), [wants, here, kind]);
  return { kind, setKind, area, setArea, from, setFrom, areaOf, menus, found, narrowed: kind !== "all" || area !== "all" || from !== "all" };
}

// The menus beside the search. more: kinds that are no device's (scenes, clocks…); alone: one of those is chosen, which has no area or integration
export function FilterMenus({ filter: f, more = [], alone, onChange, className }: { filter: ReturnType<typeof useDeviceFilter>; more?: Choice[]; alone?: boolean; onChange?: (menu: "kind" | "area" | "from", key: string) => void; className?: string }) {
  const menu = (label: string, value: string, choices: Choice[], name: "kind" | "area" | "from", set: (key: string) => void, disabled?: boolean) => <Menu label={label} value={value} choices={choices} disabled={disabled} className={disabled ? "max-lg:hidden" : undefined} onChange={k => { set(k); onChange?.(name, k); }} />;
  return (
    <div className={cn("flex min-w-0 gap-2 max-lg:basis-full", className)}>
      {menu("Kind", f.kind, [...f.menus.kinds, ...more], "kind", f.setKind)}
      {f.menus.areas.length > 1 && menu("Area", f.area, f.menus.areas, "area", f.setArea, alone)}
      {f.menus.from.length > 2 && menu("Integration", f.from, f.menus.from, "from", f.setFrom, alone)}
    </div>
  );
}

// What is chosen, with its icon (on a phone the menu's own name until something is); each choice with how many devices it leaves
function Menu({ label, value, choices, disabled, className, onChange }: { label: string; value: string; choices: Choice[]; disabled?: boolean; className?: string; onChange: (key: string) => void }) {
  const now = choices.find(c => c.key === value) ?? choices[0];
  return (
    <Select value={now.key} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} className={cn("min-w-0 gap-2 max-lg:w-auto max-lg:flex-auto max-md:gap-1 max-md:px-2 max-md:text-sm lg:w-auto lg:max-w-56", now.key !== "all" && "border-primary", className)}>
        <SelectValue><span className="flex min-w-0 items-center gap-2"><now.Icon aria-hidden className="h-4 w-4 shrink-0 text-brand max-md:hidden" /><span className="truncate max-md:hidden">{now.name}</span><span className="truncate md:hidden">{now.key === "all" ? label : now.name}</span></span></SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="max-h-(--radix-select-content-available-height)">
        {choices.map(({ key, name, Icon, count }) => (
          <SelectItem key={key} value={key} textValue={name} disabled={count === 0 && key !== now.key} className="*:last:min-w-0 *:last:flex-1">
            <span className="flex items-center gap-2.5"><Icon aria-hidden className="h-4 w-4 shrink-0 text-brand" /><span className="min-w-0 flex-1 truncate">{name}</span>{count !== undefined && <span className="pl-4 text-xs text-muted-foreground tabular-nums">{count}</span>}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
