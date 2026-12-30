"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { Check, Search } from "lucide-react";
import { CATEGORIES, kindIcon } from "@/components/integrations/DeviceCard";
import type { DeviceItem } from "@/components/integrations/device-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RowsSkeleton } from "@/components/ui/skeleton";
import { layGroups, searchDevices } from "@/lib/device-columns";
import { isLight } from "@/lib/integrations/state";
import { DEVICE_KINDS } from "@/lib/integrations/types";
import { deviceKey } from "@/lib/location/area-types";
import { cn } from "@/lib/utils";

const NARROW = 9, COLUMN = 11, FEW = 30;   // rem: a column on a phone and elsewhere; narrower than this is a phone
const keyOf = (x: DeviceItem) => deviceKey(x.integration.id, x.device.id);

// Which devices are in something (an area, a scene): every device under what it is, pressed to put it in or take it out.
// Nothing moves: a search only dims the rest (on a phone, where they wouldn't fit beside each other, it hides them).
// top: a field above the search. more: hundreds that only a search shows, and those chosen. onAll: a section has a button for all of it
export function DevicePicker({ title, description, items, more, top, chosen, summary, note, onFlip, onAll, onClose, children }: {
  title: string; description: string; items: DeviceItem[] | null; more?: DeviceItem[]; top?: React.ReactNode; chosen: Set<string>; summary: string;
  note?: (key: string) => string | undefined; onFlip: (item: DeviceItem, on: boolean) => void; onAll?: (items: DeviceItem[], on: boolean) => void; onClose: () => void; children: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [columns, setColumns] = useState(1);
  const [box, setBox] = useState<HTMLDivElement | null>(null);   // there once the dialog is
  const search = (list: DeviceItem[]) => searchDevices(list, query, x => x.device.name, x => `${x.device.model ?? ""} ${DEVICE_KINDS[x.device.kind]} ${x.integration.name}`);
  const hits = more && query.trim() ? search(more) : null, all = [...items ?? [], ...(more ?? []).filter(x => hits?.has(x) || chosen.has(keyOf(x)))], found = search(all);
  const few = columns < 3, shown = few ? all.filter(x => found.has(x)) : all;
  const groups = CATEGORIES.map(c => ({
    ...c, items: shown.filter(x => c.kinds.includes(isLight(x.device) ? "light" : x.device.kind)).sort((a, b) => a.device.name.localeCompare(b.device.name, undefined, { numeric: true })),
  })).filter(g => g.items.length);
  const places = layGroups(groups.map(g => g.items.length), columns);

  useLayoutEffect(() => {
    if (!box) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const measure = () => { const w = box.offsetWidth / rem; setColumns(Math.max(1, Math.floor(w / (w < FEW ? NARROW : COLUMN)))); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [box]);
  useEffect(() => { if (query.trim()) box?.querySelector("[data-found]")?.scrollIntoView({ block: "nearest" }); }, [box, query]);

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className={cn("flex flex-col max-md:max-h-[85dvh]", all.length > 10 ? "md:max-w-[min(80rem,calc(100vw-4rem))]" : "md:max-w-3xl")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {top}
        <label className="relative block">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search devices" className="pl-8" aria-label="Search devices" />
        </label>
        <div ref={setBox} className="-mx-1 min-h-0 overflow-y-auto">
          {!items ? <RowsSkeleton rows={5} /> : (
            <div className="grid auto-rows-[minmax(1.25rem,auto)]" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {groups.map((g, i) => {
                const Icon = kindIcon(g.kinds[0]), p = places[i], on = g.items.filter(x => chosen.has(keyOf(x))).length;
                return (
                  <section key={g.title} aria-label={g.title} className="flex p-1" style={{ gridColumn: `${p.at + 1} / span ${p.span}`, gridRow: `${p.top + 1} / span ${p.tall}` }}>
                    <div className="min-w-0 flex-1 rounded-xl bg-foreground/5 p-1.5">
                      <h3 className="flex min-h-8 items-center gap-2 px-2 text-sm font-semibold">
                        <Icon aria-hidden className={cn("h-4 w-4 shrink-0 text-brand", onAll && "max-md:hidden")} /><span className="min-w-0 flex-1 wrap-break-word">{g.title}</span>
                        {on > 0 && <span className="text-brand tabular-nums">{on}</span>}
                        {onAll && g.items.length > 1 && <Button variant="ghost" size="sm" className="-mr-1.5 h-7 px-2 text-xs max-md:h-9" onClick={() => onAll(g.items, on < g.items.length)} aria-label={`${on < g.items.length ? "All" : "None"} of ${g.title}`}>{on < g.items.length ? "All" : "None"}</Button>}
                      </h3>
                      <ul className="grid gap-x-1.5" style={{ gridTemplateColumns: `repeat(${p.span}, minmax(0, 1fr))` }}>
                        {g.items.map(x => {
                          const key = keyOf(x), inside = chosen.has(key), where = note?.(key), hit = !query.trim() || found.has(x);
                          return (
                            <li key={key} className="flex">
                              <button type="button" aria-pressed={inside} data-found={hit ? "" : undefined} onClick={() => onFlip(x, !inside)} title={`${DEVICE_KINDS[x.device.kind]} · ${x.integration.name}`}
                                className={cn("my-px flex min-h-9.5 w-full items-center gap-1.5 rounded-lg border px-2 py-0.5 text-left text-sm leading-tight transition max-md:min-h-11", inside ? "border-primary/60 bg-primary/20" : "border-transparent hover:bg-accent", !hit && "opacity-30")}>
                                <span className="min-w-0 flex-1 wrap-break-word">{x.device.name}
                                  {(where || !x.device.online) && <span className="block text-xs text-muted-foreground">{where}{where && !x.device.online && " · "}{!x.device.online && <span className="text-destructive">Offline</span>}</span>}
                                </span>
                                {inside && <Check aria-hidden className="h-4 w-4 shrink-0 text-brand" />}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </section>
                );
              })}
            </div>
          )}
          {items && !found.size && <p className="px-1 py-3 text-sm text-muted-foreground">{query.trim() ? "No device matches" : "No devices yet"}</p>}
        </div>
        <DialogFooter className="sm:items-center">
          <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground max-sm:order-last max-sm:text-center">{summary}</p>
          {children}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
