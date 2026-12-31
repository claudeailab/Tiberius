"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { DeviceIcon } from "@/components/integrations/DeviceCard";
import { FilterMenus, useDeviceFilter } from "@/components/integrations/DeviceFilter";
import type { DeviceItem } from "@/components/integrations/device-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RowsSkeleton } from "@/components/ui/skeleton";
import { entitiesOf } from "@/lib/dashboards/entities";
import { modelText, valueText, WANTS, type Row } from "@/lib/dashboards/find";
import { searchDevices } from "@/lib/device-search";
import { DEVICE_KINDS } from "@/lib/integrations/types";
import { deviceKey, type Area } from "@/lib/location/area-types";
import { cn } from "@/lib/utils";

const keyOf = (x: DeviceItem) => deviceKey(x.integration.id, x.device.id);
const plural = (n: number) => `${n} device${n === 1 ? "" : "s"}`;

// Which devices are in something (a group, an area, a scene), in the look of the dashboards' Add cards: every device with what
// it is doing now, pressed to put it in or take it out, and beside them what is in. A device never leaves its place in the list.
// top: its name, before the search. more: hundreds that only a search shows, and those chosen. inside: the title over what is in.
// about: said after how many. deviceOf: a row's device, when it is only a part of it. onAll: what the menus and the search leave can be put in together
export function DevicePicker({ title, inside, items, more, top, chosen, hint, about, areas: given, note, deviceOf, onFlip, onAll, onClose, children }: {
  title: string; inside: string; items: DeviceItem[] | null; more?: DeviceItem[]; top?: React.ReactNode; chosen: Set<string>; hint?: string; about?: string; areas?: Area[];
  note?: (key: string) => string | undefined; deviceOf?: (key: string) => string; onFlip: (item: DeviceItem, on: boolean) => void; onAll?: (items: DeviceItem[], on: boolean) => void; onClose: () => void; children: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<Set<string> | null>(null);   // on a phone: those that were in when that was asked, so that one taken out stays to put back
  const [read, setRead] = useState<Area[]>([]);
  useEffect(() => {
    if (given) return;
    let gone = false;
    fetch("/api/location/areas").then(r => r.ok ? r.json() : null).then((j: { areas: Area[] } | null) => { if (!gone && j) setRead(j.areas); }).catch(() => {});
    return () => { gone = true; };
  }, [given]);
  const areas = given ?? read, words = query.trim();

  const itemOf = useMemo(() => new Map([...items ?? [], ...more ?? []].map(x => [keyOf(x), x])), [items, more]);
  const [rows, hidden, devices] = useMemo(() => {
    const row = (x: DeviceItem): Row => ({ key: keyOf(x), entry: x, options: entitiesOf(x), found: false }), name = (a: Row, b: Row) => a.entry.device.name.localeCompare(b.entry.device.name, undefined, { numeric: true });
    const rows = (items ?? []).map(row).sort(name), hidden = (more ?? []).map(row).sort(name);
    return [rows, hidden, Object.fromEntries([...rows, ...hidden].map(x => [x.key, x.entry]))];
  }, [items, more]);
  const listed = useMemo(() => [...rows, ...hidden.filter(x => words || chosen.has(x.key))], [rows, hidden, words, chosen]);
  const filter = useDeviceFilter(listed, areas, deviceOf);
  const says = (x: Row) => [modelText(x.entry), DEVICE_KINDS[x.entry.device.kind], x.entry.integration.name, filter.areaOf.get(x.key)?.name ?? "", ...WANTS.filter(w => w.device?.(x.entry.device)).map(w => w.words)].join(" ");
  const hits = searchDevices(filter.found, query, f => f.x.entry.device.name, f => says(f.x));
  const list = filter.found.filter(f => hits.has(f) && (!only || only.has(f.x.key)));
  const inIt = [...rows, ...hidden].filter(x => chosen.has(x.key));
  const every = list.length > 0 && list.every(f => chosen.has(f.x.key)), some = (words || filter.narrowed) && list.length > 1;

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="flex h-[calc(100dvh-4rem)] max-w-[min(90rem,calc(100vw-4rem))] flex-col gap-0 overflow-hidden p-0! max-md:h-[88dvh] max-md:max-w-none">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border py-3 pr-14 pl-5 max-lg:pr-4 max-lg:pl-4 max-md:pt-6">
          <DialogTitle className={cn("mr-2 min-w-0 wrap-break-word max-lg:mr-10 max-lg:basis-full", top && "max-md:sr-only")}>{title}</DialogTitle>
          <DialogDescription className="sr-only">Press a device to add it, press it again to take it out.</DialogDescription>
          {top && <div className="max-lg:basis-full max-md:pr-10 lg:w-64">{top}</div>}
          <label className="relative block min-w-0 flex-1 max-lg:basis-full">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={query} onChange={e => { setQuery(e.target.value); setOnly(null); }} placeholder="Name, brand, room…" aria-label="Search devices" className="pl-8" />
          </label>
          <FilterMenus filter={filter} onChange={() => setOnly(null)} />
        </div>

        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(20rem,28%)]">
          <div className="min-h-0 overflow-y-auto overscroll-contain p-2.5">
            {!items ? <RowsSkeleton rows={6} /> : (
              <ul aria-label="Devices" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-x-2.5 gap-y-1">
                {list.map(({ x, first }) => {
                  const on = chosen.has(x.key), { device } = x.entry;
                  return (
                    <li key={x.key} className="flex">
                      <button type="button" aria-pressed={on} onClick={() => onFlip(itemOf.get(x.key)!, !on)}
                        className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors [contain-intrinsic-size:auto_3.25rem] [content-visibility:auto]", on ? "bg-primary/15 hover:bg-primary/25" : "hover:bg-accent")}>
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-brand"><DeviceIcon device={device} /></span>
                        <span className="min-w-0 flex-1 wrap-break-word"><span className="font-medium">{device.name}</span><span className="block text-xs text-muted-foreground">{note?.(x.key) ?? modelText(x.entry)}</span></span>
                        <span className={cn("max-w-[40%] shrink-0 text-right wrap-break-word tabular-nums", !device.online ? "text-destructive" : first.length ? "font-semibold" : "text-muted-foreground")}>{valueText(x.entry, first, devices)}</span>
                        <span aria-hidden className={cn("flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full", on && "bg-primary text-primary-foreground")}>{on && <Check className="h-3.5 w-3.5" />}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {items && !list.length && <p className="py-6 text-center text-sm text-muted-foreground">{words || filter.narrowed ? "Nothing matches" : "No devices yet"}</p>}
          </div>

          <section aria-label={inside} className="min-h-0 overflow-y-auto overscroll-contain border-l border-border p-4 max-lg:hidden">
            <h3 className="mb-3"><span className="font-semibold">{inside}</span> <span className="text-sm text-muted-foreground">{plural(chosen.size)}{about}</span></h3>
            <ul className="grid grid-cols-2 gap-3">
              {inIt.map(x => {
                const { device } = x.entry, room = note?.(x.key) ?? filter.areaOf.get(x.key)?.name, now = valueText(x.entry, [], devices);
                return (
                  <li key={x.key} className="ui-card relative flex min-h-28 flex-col gap-2 rounded-xl border border-edge bg-card p-3 shadow-xs">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-brand"><DeviceIcon device={device} /></span>
                    <span className="min-w-0 text-sm leading-snug wrap-break-word"><span className="font-medium">{device.name}</span><span className="block text-xs text-muted-foreground">{room && `${room} · `}<span className={device.online ? undefined : "text-destructive"}>{now}</span></span></span>
                    <button type="button" onClick={() => onFlip(itemOf.get(x.key)!, false)} aria-label={`Take out ${device.name}`} title="Take out" className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"><X aria-hidden className="h-4 w-4" /></button>
                  </li>
                );
              })}
            </ul>
            {!chosen.size && <p className="text-sm text-muted-foreground">Nothing yet. Press a device to add it.</p>}
          </section>
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-border px-4 py-3">
          <Button variant="outline" aria-pressed={!!only} disabled={!chosen.size && !only} onClick={() => setOnly(o => o ? null : new Set(chosen))} className="lg:hidden">{only ? "Show all" : `${chosen.size} chosen`}</Button>
          {onAll && some && <Button variant="outline" onClick={() => onAll(list.map(f => itemOf.get(f.x.key)!), !every)}>{every ? "Take out" : "Add"} all {list.length}</Button>}
          <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground max-lg:sr-only">{hint ?? "Press a device to add it, press it again to take it out"}</p>
          <span className="flex gap-2 max-lg:ml-auto">{children}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
