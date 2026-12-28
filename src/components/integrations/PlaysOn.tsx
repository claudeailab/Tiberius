"use client";

import { useEffect, useState } from "react";
import { ListMusic, Trash2 } from "lucide-react";
import { failed } from "@/components/integrations/device-ui";
import { PairSteps } from "@/components/integrations/PairSteps";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Range } from "@/components/ui/range";
import { MEDIA_LABELS, chosenIn, optionLabel, ticked, type PlayerChoice } from "@/lib/integrations/media";
import type { MediaState, PlayersInfo, Speaker } from "@/lib/integrations/types";
import { cn } from "@/lib/utils";

const row = "flex min-h-11 min-w-0 flex-1 items-center gap-3 py-1.5 text-sm font-medium";
const grid = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-x-6";

// Every player with a box to tick: where it plays. Speakers that can play along are ticked as many as wanted, the others one
// at a time (`ticked` works out what goes together). remove: takes a player away for good
export function PlayerList({ of, value, onChange, disabled, remove }: { of: PlayerChoice; value: string; onChange: (value: string, label?: string) => void; disabled?: boolean; remove?: (name: string) => void }) {
  const { lead, refs } = chosenIn(of, value);
  const items = [...of.options.map(o => ({ id: o.value, name: o.label, on: o.value === lead })), ...(of.speakers?.others ?? []).map(o => ({ id: o.ref, name: o.label, on: refs.includes(o.ref) }))].sort((a, b) => a.name.localeCompare(b.name));
  const tick = (id: string) => { const next = ticked(of, value, id); if (next !== value) onChange(next, optionLabel(of, next)); };
  return (
    <div>
      <ul className={grid}>
        {items.map(x => (
          <li key={x.id} className="flex min-w-0 items-center border-b border-border">
            <label className={cn(row, disabled ? "opacity-60" : "cursor-pointer")}>
              <input type="checkbox" checked={x.on} disabled={disabled} onChange={() => tick(x.id)} className="h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
              <span className="min-w-0 wrap-anywhere">{x.name}</span>
            </label>
            {remove && <Button variant="ghost" size="icon" className="shrink-0 text-muted-foreground" aria-label={`Remove ${x.name}`} title="Remove" onClick={() => remove(x.name)}><Trash2 className="h-4 w-4" /></Button>}
          </li>
        ))}
      </ul>
      {!!of.speakers?.others.length && <p className="mt-2 text-xs text-muted-foreground">{list(of.speakers.others.map(o => o.label))} can play along with a HomePod. The others play one at a time.</p>}
    </div>
  );
}
const list = (names: string[]) => names.length > 3 ? "The Echo Dots" : new Intl.ListFormat("en").format(names);

// Where it plays: a button with the names, and the list behind it. speakers: Spotify's HomePods that aren't connected to it yet;
// manage: the address where players are removed and timed (the player's own page); trigger: a dashboard card's own button
export function PlaysOn({ media: m, run, disabled, speakers = [], manage, onChanged, trigger }: {
  media: MediaState; run: (key: "source", value: string, label?: string) => unknown; disabled?: boolean; speakers?: Speaker[]; manage?: string; onChanged?: () => void; trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [info, setInfo] = useState<PlayersInfo | null>(null);
  const [drag, setDrag] = useState<{ ref: string; ms: number } | null>(null);
  useEffect(() => {
    if (!open || !manage) return;
    let gone = false;
    fetch(manage, { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null).then(j => { if (!gone && j) setInfo(j); });
    return () => { gone = true; };
  }, [open, manage]);
  const can = m.supports.includes("source"), all = can ? m.sources ?? [] : [], options = all.filter(s => !speakers.some(x => x.name === s.label));
  if (!all.length && !speakers.length && !manage) return null;
  const of = { options, speakers: m.speakers }, name = m.on ?? optionLabel(of, m.source ?? "");

  async function save(next: PlayersInfo, body: object, listed: boolean) {
    const before = info;
    setInfo(next);
    const res = await fetch(manage!, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) { setInfo(before); failed((await res?.json().catch(() => null))?.error ?? "Couldn't save"); return; }
    if (listed) onChanged?.();
  }
  const setRemoved = (removed: string[]) => save({ ...info!, removed }, { removed }, true);
  const commit = () => {
    if (!drag || !info) return;
    const timed = info.speakers.map(s => s.ref === drag.ref ? { ...s, later: drag.ms } : s);
    setDrag(null);
    save({ ...info, speakers: timed }, { later: Object.fromEntries(timed.map(s => [s.ref, s.later])) }, false);
  };

  return (
    <Dialog open={open} onOpenChange={o => { setOpen(o); if (!o) setAsked(null); }}>
      <DialogTrigger asChild>
        {trigger ?? <Button variant="outline" disabled={disabled} aria-label={`${MEDIA_LABELS.source}: ${name ?? "not chosen"}`} className="h-auto min-h-9 w-full py-2 justify-start gap-2 whitespace-normal text-left font-normal"><ListMusic aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="min-w-0 wrap-anywhere">{name ?? "Choose where it plays"}</span></Button>}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{MEDIA_LABELS.source}</DialogTitle><DialogDescription className={cn(options.length > 0 && "sr-only")}>{options.length ? "Tick where it plays." : "Spotify lists no player now. Open it on one."}</DialogDescription></DialogHeader>
        <div className="flex flex-col gap-5">
          {options.length > 0 && <PlayerList of={of} value={m.source ?? ""} disabled={disabled} onChange={(v, l) => run("source", v, l)} remove={info ? gone => setRemoved([...new Set([...info.removed, gone])]) : undefined} />}
          {speakers.length > 0 && (
            <section>
              <h3 className="font-semibold">Not connected to Spotify yet</h3>
              <ul>
                {speakers.map(s => (
                  <li key={s.name} className="border-b border-border py-2 text-sm last:border-b-0">
                    <div className="flex items-center justify-between gap-3"><span className="min-w-0 font-medium wrap-anywhere">{s.name}</span>{s.state === "pair" && asked !== s.name && <Button size="sm" variant="outline" onClick={() => setAsked(s.name)}>Connect</Button>}</div>
                    {(s.state !== "pair" || asked === s.name) && <div className={cn("mt-1.5", s.state === "problem" ? "text-destructive" : "text-muted-foreground")}>{s.state === "pair" ? <PairSteps name={s.name} /> : s.text}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!!info?.speakers.length && (
            <section>
              <h3 className="font-semibold">Timing</h3>
              <p className="mb-2 text-sm text-muted-foreground">They play at the same moment. If you still hear an echo, move the slider while music plays, until it is gone.</p>
              <div className={grid}>
                {info.speakers.map(s => {
                  const ms = drag?.ref === s.ref ? drag.ms : s.later;
                  return (
                    <div key={s.ref} className="py-1.5">
                      <p className="mb-1 flex items-baseline justify-between gap-3 text-sm font-medium"><span className="min-w-0 wrap-anywhere">{s.name}</span><span className="shrink-0 font-normal tabular-nums text-muted-foreground">{ms ? `${Math.abs(ms)} ms ${ms > 0 ? "later" : "earlier"}` : "As it is"}</span></p>
                      <Range aria-label={`${s.name}: how much later`} aria-valuetext={`${ms} milliseconds`} min={-300} max={300} step={5} value={ms} onChange={e => setDrag({ ref: s.ref, ms: Number(e.target.value) })} onPointerUp={commit} onKeyUp={commit} onBlur={commit} className="w-full" />
                    </div>
                  );
                })}
              </div>
            </section>
          )}
          {!!info?.removed.length && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">{info.removed.length} removed</summary>
              <ul>{info.removed.map(gone => <li key={gone} className="flex min-h-11 items-center justify-between gap-3"><span className="min-w-0 wrap-anywhere">{gone}</span><Button size="sm" variant="ghost" onClick={() => setRemoved(info.removed.filter(x => x !== gone))}>Bring back</Button></li>)}</ul>
            </details>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
