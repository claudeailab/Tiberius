"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { CARD_TYPES, type CardKind, type CardType, type Catalog } from "@/lib/automations/flow-types";
import { CARD_ICONS, KIND_STYLE, missing } from "@/components/automations/flow-ui";

const KINDS: { kind: CardKind; says: string }[] = [{ kind: "when", says: "Starts the flow" }, { kind: "and", says: "Checks, and chooses the way" }, { kind: "then", says: "Does something" }];
const TYPES = Object.keys(CARD_TYPES) as CardType[];

// Every card a flow can have: on a wide screen all of them side by side, Then in two columns; on a phone a kind at a
// time. It keeps its size while searching. The search looks through all, also by the names Node-RED uses, and Enter takes the first one found
export function AddCard({ catalog, joined, first, onAdd, onClose }: { catalog: Catalog | null; joined: string | null; first: CardKind; onAdd: (t: CardType) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState<CardKind>(first);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (t: CardType) => { const c = CARD_TYPES[t], all = `${c.label} ${c.hint} ${c.words}`.toLowerCase(); return words.every(w => all.includes(w)); };
  // What is called so comes before what is only described so
  const named = (t: CardType) => words.every(w => CARD_TYPES[t].label.toLowerCase().includes(w));
  const groups = KINDS.map(k => ({ ...k, types: TYPES.filter(t => CARD_TYPES[t].kind === k.kind && fits(t)) }));
  const found = groups.flatMap(g => g.types), best = words.length ? found.find(named) ?? found[0] : undefined;

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-[84rem] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 overflow-hidden h-[calc(100dvh-2rem)] lg:h-[min(50rem,calc(100dvh-2rem))]">
        <DialogHeader>
          <DialogTitle>Add Card</DialogTitle>
          <DialogDescription>{joined ?? "When starts a flow, And checks, Then acts."}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-56">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search" aria-label="Search the cards" className="pl-9"
              onKeyDown={e => { if (e.key === "Enter" && best) { e.preventDefault(); onAdd(best); } }} />
          </label>
          {!words.length && <span className="md:hidden"><Segmented value={shown} options={KINDS.map(k => ({ value: k.kind, label: KIND_STYLE[k.kind].title }))} onChange={setShown} /></span>}
        </div>
        <div className="-mx-2 grid min-h-0 content-start gap-x-3 gap-y-4 overflow-y-auto overscroll-contain px-2 lg:grid-cols-4">
          {groups.filter(g => g.types.length).map(g => (
            <section key={g.kind} aria-label={KIND_STYLE[g.kind].title} className={cn("min-w-0", g.kind === "then" && "lg:col-span-2", !words.length && g.kind !== shown && "max-md:hidden")}>
              <h3 className="flex items-center gap-2 px-2 pb-1.5 text-sm text-muted-foreground">
                <span className={cn("rounded px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider", KIND_STYLE[g.kind].badge)}>{KIND_STYLE[g.kind].title}</span>{g.says}
              </h3>
              <div className={cn("gap-5 sm:columns-2", g.kind !== "then" && "lg:columns-1")}>
                {g.types.map(t => {
                  const Icon = CARD_ICONS[t], lacks = missing(t, catalog);
                  return (
                    <button key={t} type="button" onClick={() => onAdd(t)} className={cn("mb-0.5 flex w-full break-inside-avoid items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40", t === best && "bg-accent")}>
                      <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md", KIND_STYLE[g.kind].tint)}><Icon className="h-4 w-4" /></span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium leading-snug">{CARD_TYPES[t].label}</span>
                        <span className="block text-xs leading-snug text-muted-foreground">{CARD_TYPES[t].hint}</span>
                        {lacks && <span className="block text-xs leading-snug text-warning">{lacks}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {!found.length && <p className="py-8 text-center text-sm text-muted-foreground lg:col-span-4">No card matches “{query.trim()}”</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
