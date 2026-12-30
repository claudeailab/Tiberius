"use client";

import { useId, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { listTitle } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

export interface PickItem<T> {
  value: T; label: string;
  group?: string;            // the title it is under
  note?: string;             // beside it: "now", "offline"
  bad?: boolean;             // the note is a problem
  words?: string;            // found by these too
  first?: boolean;           // before the alphabet: "Anyone"
}

const inOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const FEW = 5;                                     // so many are seen at once: no search
const AROUND = 3.5;                                // rem: the search
const EDGE = 8, GAP = 4;                           // px to the window's edge, and to the field

// Every list of a flow's card, and of countries: from A to Z, with a search, under titles where it has groups. other: a last row for what isn't listed
export function PickMenu<T extends string | number>({ label, items, value, onChange, placeholder, shown, lastGroup, other, empty = "Nothing here" }: {
  label: string; items: PickItem<T>[]; value: T | undefined; onChange: (v: T) => void; placeholder: string;
  shown?: string;            // in the field, for the chosen one: where there is no room for its name
  lastGroup?: string; other?: { label: string; typed?: string; onChoose: (typed: string) => void }; empty?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [offset, setOffset] = useState(GAP);
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const now = items.find(i => i.value === value), typed = query.trim();

  const offered = useMemo(() => [...items].sort((a, b) =>
    Number(a.group === lastGroup) - Number(b.group === lastGroup) || inOrder(a.group ?? "", b.group ?? "") || Number(!!b.first) - Number(!!a.first) || inOrder(a.label, b.label)), [items, lastGroup]);
  const groups = useMemo(() => {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    const found = offered.filter(i => words.every(w => `${i.label} ${i.group ?? ""} ${i.words ?? ""}`.toLowerCase().includes(w)));
    return [...new Set(found.map(i => i.group))].map(title => ({ title, items: found.filter(i => i.group === title) }));
  }, [offered, typed]);
  const flat = groups.flatMap(g => g.items), count = flat.length + (other ? 1 : 0);

  function show(o: boolean) {
    setOpen(o);
    if (!o || !trigger.current) return;
    setQuery("");
    setActive(Math.max(0, offered.findIndex(i => i.value === value)));
    // Low on the page there is no room for the list, neither under the field nor above: it then lies over the field
    const field = trigger.current.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize), phone = matchMedia("(max-width: 767px)").matches;   // its rows are taller
    const tall = rem * Math.min(phone ? 47 : 37, AROUND + (phone ? 2.8 : 2) * (items.length + new Set(items.map(i => i.group)).size + 1)), below = innerHeight - EDGE - GAP - field.bottom;
    setOffset(tall <= below || tall <= field.top - GAP - EDGE ? GAP : GAP - Math.min(tall - below, field.bottom + GAP - EDGE));
  }
  function choose(n: number) {
    const i = flat[n];
    if (!i && !other) return;
    setOpen(false);
    if (!i) other?.onChoose(typed);
    else if (i.value !== value) onChange(i.value);
  }
  // The chosen row is scrolled into view by the keyboard only: under the mouse the list stays still
  function move(e: React.KeyboardEvent, to: number) {
    e.preventDefault();
    setActive(Math.max(0, Math.min(to, count - 1)));
    requestAnimationFrame(() => list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" }));
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") move(e, active + 1);
    else if (e.key === "ArrowUp") move(e, active - 1);
    else if (e.key === "Enter" && active < count) { e.preventDefault(); choose(active); }
  }
  const row = (n: number) => ({
    type: "button" as const, tabIndex: -1, "data-active": active === n || undefined, onClick: () => choose(n),
    onPointerMove: (e: React.PointerEvent) => { if (e.pointerType === "mouse" && active !== n) setActive(n); },
  });
  const rowClass = (n: number, inGroup: boolean) => cn("ui-menu-item flex w-full items-center gap-2 py-1.5 pr-3 text-left text-sm", inGroup ? "pl-6" : "pl-3", active === n && "bg-accent text-accent-foreground");

  return (
    <Popover.Root open={open} onOpenChange={show} modal>
      <Popover.Trigger asChild>
        <button ref={trigger} type="button" role="combobox" aria-label={label} aria-expanded={open} aria-haspopup="listbox" aria-controls={id} className="ui-input flex min-h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-1 text-left text-sm shadow-xs transition-[color,box-shadow,border-color] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/25">
          <span className={cn("min-w-0 wrap-break-word", !now && "text-muted-foreground")}>{now ? shown ?? `${now.label}${now.note ? ` · ${now.note}` : ""}` : placeholder}</span>
          <ChevronDown aria-hidden className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start" sideOffset={offset} collisionPadding={EDGE} onKeyDown={onKeyDown} aria-label={label}
          onOpenAutoFocus={e => {
            e.preventDefault();
            // With a mouse, ready to type (on a phone the keyboard would cover the list)
            if (search.current && matchMedia("(pointer: fine)").matches) search.current.focus({ preventScroll: true });
            else list.current?.focus({ preventScroll: true });
            list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "center" });
          }}
          className="ui-menu z-50 flex max-h-[min(37rem,var(--radix-popover-content-available-height,37rem))] max-md:max-h-[min(47rem,var(--radix-popover-content-available-height,47rem))] w-[max(var(--radix-popover-trigger-width),16rem)] flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg outline-none data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
        >
          {items.length > FEW && (
            <label className="relative block shrink-0 p-1.5">
              <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input ref={search} type="search" value={query} onChange={e => { setQuery(e.target.value); setActive(0); list.current?.scrollTo({ top: 0 }); }} placeholder="Search" aria-label="Search" className="pl-8" />
            </label>
          )}
          <div ref={list} role="listbox" id={id} aria-label={label} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {groups.map(g => (
                <div key={g.title ?? ""} role="group" aria-label={g.title} className={g.title ? "pb-1" : "py-1"}>
                  {g.title && <p className={cn(listTitle, "sticky top-0 z-10 mb-1")}>{g.title}</p>}
                  {g.items.map(i => {
                    const n = flat.indexOf(i), on = i.value === value;
                    return (
                      <button key={String(i.value)} {...row(n)} role="option" aria-selected={on} className={rowClass(n, !!g.title)}>
                        <span className="min-w-0 flex-1 wrap-break-word">{i.label}</span>
                        {i.note && <span className={cn("max-w-1/2 text-right text-xs wrap-break-word", i.bad ? "text-destructive" : "text-muted-foreground")}>{i.note}</span>}
                        {on && <Check aria-hidden className="h-4 w-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))}
              {!flat.length && <p className="px-3 py-6 text-center text-sm text-muted-foreground">{typed ? "Nothing matches" : empty}</p>}
            </div>
            {other && <div className="shrink-0 border-t py-1"><button {...row(flat.length)} role="option" aria-selected={false} className={rowClass(flat.length, false)}><span className="min-w-0 wrap-anywhere">{typed ? `${other.typed ?? "Use"} “${typed}”` : other.label}</span></button></div>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
