"use client";

import { useEffect, useMemo, useState } from "react";
import { ChartLine, Check, ChevronLeft, Clock, CloudSun, Image as ImageIcon, List, Map as MapIcon, MapPin, Search, Sparkles, Type, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DeviceIcon } from "@/components/integrations/DeviceCard";
import { FilterMenus, useDeviceFilter, type Choice, type Found } from "@/components/integrations/DeviceFilter";
import type { Area } from "@/lib/location/area-types";
import { resolve } from "@/lib/dashboards/entities";
import { modelText, rowsOf, searchRows, valueText, type Row } from "@/lib/dashboards/find";
import { CLOCKS, FORECASTS, galleryOf } from "@/lib/dashboards/styles";
import { entityKey, type Draft } from "@/lib/dashboards/types";
import { cn } from "@/lib/utils";
import { useDash } from "./context";
import { ICONS } from "./icons";
import { Preview, Previews } from "./Preview";

const every = () => true;
const LIST = "List of Devices";

interface Offer { key: string; label: string; draft: Draft; short?: string; words?: string; caption?: boolean }   // short: its name here, under the device's own; words: found by these too; caption: its label is said under it
interface Section extends Choice { offers: Offer[] }   // a kind that is no device's: one thing each, never several together

const ofScene = (s: { id: number; name: string }): Offer => ({ key: `scene:${s.id}`, label: s.name, draft: { type: "button", action: "scene", sceneId: s.id } });

// Adding cards: the menus beside the search narrow the devices (what to see, area, integration); then, from left to right,
// the devices and everything the chosen one can show as finished cards with its values now. Press as many as wanted, from any device, and add them together. On a phone the
// device's cards follow the list of devices.
export function AddCards({ open, onOpenChange, areas, onAdd, onWeather }: { open: boolean; onOpenChange: (o: boolean) => void; areas: Area[]; onAdd: (d: Draft[]) => void; onWeather: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[calc(100dvh-4rem)] max-w-[min(90rem,calc(100vw-4rem))] flex-col gap-0 overflow-hidden p-0! max-md:h-[88dvh] max-md:max-w-none">
        <Chooser areas={areas} onAdd={onAdd} onWeather={onWeather} />
      </DialogContent>
    </Dialog>
  );
}

function Chooser({ areas, onAdd, onWeather }: { areas: Area[]; onAdd: (d: Draft[]) => void; onWeather: () => void }) {
  const { devices, scenes, plans, weather } = useDash();
  const [query, setQuery] = useState("");
  const [device, setDevice] = useState<string | null>(null);   // the one whose cards are shown; on a wide screen the first until one is pressed
  const [chosen, setChosen] = useState<Offer[]>([]);
  const words = query.trim();

  const [people, all] = useMemo(() => {
    const rows = rowsOf(devices, every), person = (x: Row) => !!x.entry.device.person;
    return [rows.filter(person), rows.filter(x => !person(x))];
  }, [devices]);
  const filter = useDeviceFilter(all, areas), { kind, setKind, found, narrowed } = filter;

  const floors = useMemo((): Offer[] => (plans?.length ? plans : [undefined]).map(p => ({ key: `floorplan:${p?.id ?? ""}`, label: p?.name ?? "Floorplan", draft: { type: "floorplan", planId: p?.id }, words: "floorplans home map", caption: !!p })), [plans]);
  const clocks = useMemo(() => CLOCKS.map((s): Offer => ({ key: `clock:${s.label}`, ...s, words: "clocks time date", caption: true })), []);
  const missing = !!weather && !weather.data;   // no forecast: said once, not on every card
  const forecasts = useMemo(() => (missing ? FORECASTS.slice(0, 1) : FORECASTS).map((s): Offer => ({ key: `weather:${s.label}`, ...s, words: "weather forecast", caption: !missing })), [missing]);
  const who = useMemo((): Offer[] => people.length ? [
    { key: "who", label: "Who's home", draft: { type: "entities", name: "Who's home", entities: people.slice(0, 30).map(x => x.options[0].ref), alert: "never" } },
    ...people.map((x): Offer => ({ key: x.key, label: x.entry.device.name, draft: { type: "tile", entity: x.options[0].ref, parts: [], alert: "never" } })),
  ] : [], [people]);
  const sections = useMemo((): Section[] => {
    const own = (label: string, draft: Draft, words: string): Offer => ({ key: label, label, draft, words, caption: true });
    return ([
      { key: "floorplans", name: "Floorplans", Icon: MapIcon, offers: floors, count: plans?.length || undefined },
      { key: "clocks", name: "Clocks", Icon: Clock, offers: clocks },
      { key: "weather", name: "Weather", Icon: CloudSun, offers: forecasts },
      { key: "scenes", name: "Scenes", Icon: Sparkles, offers: scenes.map(ofScene) },
      { key: "people", name: "People", Icon: ICONS.users as React.ElementType, offers: who },
      { key: "text", name: "Text", Icon: Type, offers: [own("Heading", { type: "text", text: "Heading", size: "heading" }, "text title"), own("Text", { type: "text", text: "A note", size: "text" }, "note words")] },
      { key: "lists", name: "Lists", Icon: List, offers: [own(LIST, { type: "entities", entities: all.slice(0, 4).map(x => x.options[0].ref) }, "lists")] },
      { key: "graphs", name: "Graphs", Icon: ChartLine, offers: [own("Graph of Several Values", { type: "history", entities: [], hours: 24 }, "graphs charts history")] },
      { key: "pictures", name: "Pictures", Icon: ImageIcon, offers: [own("Picture", { type: "picture", badges: [] }, "pictures photos images")] },
      { key: "maps", name: "Maps", Icon: MapPin, offers: [own("Map of Your Zones", { type: "map" }, "maps"), ...(people.length ? [own("Map with People", { type: "map", people: true }, "maps")] : [])] },
    ] as Section[]).filter(x => x.offers.length).map(x => ({ count: x.offers.length, ...x }));
  }, [floors, plans, clocks, forecasts, scenes, who, all, people]);
  const extra = sections.some(x => x.key === kind);

  // The chosen devices, or those of them the words find
  const list = useMemo((): Found[] => {
    if (extra) return [];
    if (words) return searchRows(found.map(f => f.x), areas, words).map(x => x.found ? { x: all.find(a => a.key === x.key)!, first: x.options } : { x, first: found.find(f => f.x.key === x.key)!.first });
    return kind === "power" ? [...found].sort((a, b) => (b.x.entry.device.power ?? -1) - (a.x.entry.device.power ?? -1)) : found;
  }, [words, all, areas, found, kind, extra]);
  const extras = useMemo((): { title: string; offers: Offer[] }[] => {
    if (!words) return sections.filter(x => x.key === kind).map(x => ({ title: "", offers: x.offers }));
    const says = (o: Offer) => { const text = `${o.label} ${o.words ?? ""}`.toLowerCase(); return words.toLowerCase().split(/\s+/).every(w => text.includes(w)); };
    return narrowed ? [] : sections.map(x => ({ title: x.name, offers: x.offers.filter(says) })).filter(g => g.offers.length);
  }, [words, kind, narrowed, sections]);
  const askedWeather = extras.some(g => g.offers.some(o => o.draft.type === "weather"));
  useEffect(() => { if (askedWeather) onWeather(); }, [askedWeather, onWeather]);

  const pressed = list.find(f => f.x.key === device), shown = pressed ?? list[0];
  const groups = useMemo((): { title: string; offers: Offer[] }[] => {
    const own = shown ? galleryOf(shown.x.entry, shown.first, devices).map(g => ({ title: g.title, offers: g.cards.map(draft => { const label = resolve(draft.entity, devices).name, own = `${shown.x.entry.device.name} `; return { key: entityKey(draft.entity!), label, draft, short: !label.startsWith(own) ? undefined : draft.type === "button" ? own.trim() : label.slice(own.length) }; }) })) : [];
    return [...(pressed ? [] : extras), ...own];
  }, [shown, pressed, extras, devices]);

  const toggle = (o: Offer) => setChosen(c => c.some(x => x.key === o.key) ? c.filter(x => x.key !== o.key) : [...c, o]);
  // A new list starts empty: its preview only shows what one looks like
  const add = () => onAdd(chosen.map(({ key, draft: d }) => key === LIST ? { ...d, entities: [] } : d));

  const wide = !list.length;   // scenes, clock…: no device to choose first
  const picked = new Set(chosen.map(o => o.key));

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border py-3 pr-14 pl-5 max-lg:pr-4 max-lg:pl-4 max-md:pt-6">
        <DialogTitle className="mr-2 shrink-0 max-md:sr-only">Add cards</DialogTitle>
        <DialogDescription className="sr-only">Choose what to see, then the device, then the cards to put on the page.</DialogDescription>
        <label className="relative block min-w-0 flex-1 max-lg:mr-10">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={query} onChange={e => { setQuery(e.target.value); setDevice(null); if (extra) setKind("all"); }} placeholder="Name, brand, room…" aria-label="Search devices and values" className="pl-8" />
        </label>
        <FilterMenus filter={filter} more={sections} alone={extra} className={pressed && "max-lg:hidden"}
          onChange={(menu, k) => { setDevice(null); if (menu === "kind" && sections.some(x => x.key === k)) { setQuery(""); filter.setArea("all"); filter.setFrom("all"); } }} />
      </div>

      <div className={cn("grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]", !wide && "lg:grid-cols-[20rem_minmax(0,1fr)]")}>
        {!wide && (
          <div role="group" aria-label="Devices" className={cn("min-h-0 overflow-y-auto overscroll-contain border-border p-2.5 lg:border-r", pressed && "max-lg:hidden")}>
            {list.map(f => {
              const { x, first } = f, on = f === shown;
              return (
                <button key={x.key} type="button" aria-pressed={on} onClick={() => setDevice(x.key)}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors [contain-intrinsic-size:auto_3.25rem] [content-visibility:auto]", on ? "hover:bg-accent lg:bg-primary/15" : "hover:bg-accent")}>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-brand"><DeviceIcon device={x.entry.device} /></span>
                  <span className="min-w-0 flex-1 wrap-break-word"><span className="font-medium">{x.entry.device.name}</span><span className="block text-xs text-muted-foreground">{modelText(x.entry)}</span></span>
                  <span className={cn("max-w-[45%] shrink-0 text-right wrap-break-word tabular-nums", !x.entry.device.online ? "text-destructive" : first.length ? "font-semibold" : "text-muted-foreground")}>{valueText(x.entry, first, devices)}</span>
                </button>
              );
            })}
            {extras.length > 0 && <div className="lg:hidden"><Gallery groups={extras} picked={picked} onPick={toggle} /></div>}
          </div>
        )}

        <div className={cn("flex min-h-0 flex-col", !pressed && !wide && "max-lg:hidden")}>
          {shown && (
            <div className="flex shrink-0 items-center gap-2 px-4 pt-3">
              <Button variant="outline" size="icon" className="h-9 w-9 shrink-0 lg:hidden" onClick={() => setDevice(null)} aria-label="Back to the devices"><ChevronLeft className="h-4 w-4" /></Button>
              <p className="min-w-0 wrap-break-word"><span className="font-semibold">{shown.x.entry.device.name}</span> <span className="text-sm text-muted-foreground">{modelText(shown.x.entry)}</span></p>
            </div>
          )}
          <div key={`${kind}|${words}|${shown?.x.key}`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pt-3">
            <Gallery groups={groups} picked={picked} onPick={toggle} />
            {!groups.length && <p className="py-6 text-center text-sm text-muted-foreground">{words ? "Nothing matches" : all.length ? "No devices here" : "No devices yet"}</p>}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3 border-t border-border px-4 py-3">
        <div aria-label="Chosen cards" className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {chosen.map(o => (
            <button key={o.key} type="button" onClick={() => toggle(o)} aria-label={`Leave out ${o.label}`} className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-edge bg-card pr-2 pl-3 text-sm transition-colors hover:bg-accent">
              {o.label}<X aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          ))}
          {!chosen.length && <span className="text-sm text-muted-foreground">Press the cards you want</span>}
        </div>
        <Button onClick={add} disabled={!chosen.length} className="shrink-0">{chosen.length > 1 ? `Add ${chosen.length} cards` : "Add card"}</Button>
      </div>
    </>
  );
}

function Gallery({ groups, picked, onPick }: { groups: { title: string; offers: Offer[] }[]; picked: Set<string>; onPick: (o: Offer) => void }) {
  return (
    <Previews drafts={groups.flatMap(g => g.offers.map(o => o.draft))}>
      <div className="space-y-4">
        {groups.map(g => (
          <section key={g.title} aria-label={g.title || "Cards"}>
            {g.title && <h3 className="mb-1.5 text-sm font-semibold">{g.title}</h3>}
            <div className={cn("grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3 max-md:grid-cols-2", g.offers.some(o => o.caption) ? "auto-rows-[9.75rem]" : "auto-rows-[8.5rem]")}>
              {g.offers.map(o => (
                <div key={o.key} className="relative flex min-h-0 flex-col">
                  <Preview draft={o.short ? { ...o.draft, name: o.short } : o.draft} label={o.label} chosen={picked.has(o.key)} onPick={() => onPick(o)} className="min-h-0 flex-1" />
                  {o.caption && <p aria-hidden className={cn("mt-1 truncate text-center text-xs", picked.has(o.key) ? "font-semibold text-brand" : "text-muted-foreground")}>{o.label}</p>}
                  {picked.has(o.key) && <span aria-hidden className="pointer-events-none absolute -top-2 -right-2 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground shadow"><Check className="h-4 w-4" /></span>}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Previews>
  );
}
