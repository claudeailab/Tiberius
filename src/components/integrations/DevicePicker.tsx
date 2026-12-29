"use client";

import { useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { DeviceIcon } from "@/components/integrations/DeviceCard";
import type { DeviceItem } from "@/components/integrations/device-ui";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RowsSkeleton } from "@/components/ui/skeleton";
import { DEVICE_KINDS } from "@/lib/integrations/types";
import { deviceKey } from "@/lib/location/area-types";
import { cn } from "@/lib/utils";

const row = "flex min-h-10 items-center gap-2.5 rounded-lg border px-3 py-1.5 text-left text-sm transition-colors max-md:min-h-11";

export interface Inside { key: string; name: string; item?: DeviceItem; note?: string }

// Which devices are in something (an area, a scene): those that aren't, to press and add, and beside them those that are.
// Rows go from left to right and scroll only down. `first`: devices with this in their name come first
export function DevicePicker({ title, description, items, inside, insideTitle, insideNote, note, first, onAdd, onRemove, onClose, children }: {
  title: string; description: string; items: DeviceItem[] | null;
  inside: Inside[]; insideTitle: string; insideNote?: string;
  note?: (key: string) => string | undefined; first?: string;
  onAdd: (item: DeviceItem) => void; onRemove: (key: string) => void; onClose: () => void; children: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean), lead = first?.toLowerCase();
  const keyOf = (x: DeviceItem) => deviceKey(x.integration.id, x.device.id), taken = new Set(inside.map(x => x.key));
  const early = (x: DeviceItem) => lead && x.device.name.toLowerCase().includes(lead) ? 0 : 1;
  const others = (items ?? []).filter(x => !taken.has(keyOf(x)))
    .filter(x => { const text = `${x.device.name} ${x.device.model ?? ""} ${DEVICE_KINDS[x.device.kind]} ${x.integration.name}`.toLowerCase(); return words.every(w => text.includes(w)); })
    .sort((a, b) => early(a) - early(b) || a.device.name.localeCompare(b.device.name, undefined, { numeric: true }));
  const many = (items?.length ?? 0) > 10;
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className={cn("flex flex-col max-md:max-h-[85dvh]", many ? "md:max-w-[min(80rem,calc(100vw-4rem))]" : "md:max-w-3xl")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="@container flex min-h-0 flex-col">
          <div className="grid min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-3 @2xl:grid-cols-[minmax(0,1fr)_16rem] @2xl:gap-x-5 @5xl:grid-cols-[minmax(0,1fr)_18rem]">
            <label className="relative block">
              <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search devices" className="pl-8" aria-label="Search devices" />
            </label>
            {/* Narrow: one list that scrolls, what is in it on top. Wide: two beside each other, each scrolling by itself */}
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto @2xl:contents">
              <section aria-label={insideTitle} className="flex min-h-0 shrink-0 flex-col gap-2 rounded-xl bg-foreground/5 p-3 @2xl:col-start-2 @2xl:row-span-2 @2xl:row-start-1">
                <h3 className="text-sm font-semibold">{insideTitle} <span className="font-normal text-muted-foreground tabular-nums">{inside.length}</span></h3>
                {inside.length > 0 && <ul className="flex min-h-0 flex-wrap gap-1.5 @2xl:flex-col @2xl:flex-nowrap @2xl:overflow-y-auto">
                  {inside.map(x => (
                    <li key={x.key} className={cn(row, "min-w-0 max-w-full border-primary/50 @2xl:shrink-0 bg-primary/15 py-1 pr-1")}>
                      {x.item && <span aria-hidden className="shrink-0 text-brand"><DeviceIcon device={x.item.device} /></span>}
                      <span className="min-w-0 flex-1 wrap-break-word">{x.name}{x.note && <span className="block text-xs text-muted-foreground">{x.note}</span>}</span>
                      <button type="button" onClick={() => onRemove(x.key)} aria-label={`Remove ${x.name}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-md:h-9 max-md:w-9"><X className="h-4 w-4" /></button>
                    </li>
                  ))}
                </ul>}
                {(insideNote || !inside.length) && <p className="text-sm text-muted-foreground">{insideNote ?? "Nothing yet"}</p>}
              </section>
              <section aria-label="Press to add" className="flex min-h-0 flex-col gap-2 @max-2xl:shrink-0 @2xl:col-start-1 @2xl:row-start-2">
                <h3 className="text-sm font-semibold">Press to add {items && <span className="font-normal text-muted-foreground tabular-nums">{others.length}</span>}</h3>
                {!items ? <RowsSkeleton rows={5} /> : others.length ? (
                  <ul className="grid min-h-0 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-1.5 @2xl:overflow-y-auto">
                    {others.map(x => {
                      const key = keyOf(x), where = note?.(key);
                      return (
                        <li key={key} className="flex">
                          <button type="button" onClick={() => onAdd(x)} title={`${DEVICE_KINDS[x.device.kind]} · ${x.integration.name}`} className={cn(row, "w-full border-transparent bg-foreground/5 hover:bg-accent")}>
                            <span aria-hidden className="shrink-0 text-brand"><DeviceIcon device={x.device} /></span>
                            <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2">
                              <span className="min-w-0 wrap-break-word">{x.device.name}</span>
                              {where && <span className="text-xs text-muted-foreground">{where}</span>}
                            </span>
                            {!x.device.online && <span className="shrink-0 text-xs text-destructive">Offline</span>}
                            <Plus aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">{words.length ? "No other device matches" : "No other devices"}</p>}
              </section>
            </div>
          </div>
        </div>
        <DialogFooter>{children}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
