"use client";

import { useEffect, useState } from "react";
import { ListMusic } from "lucide-react";
import { failed } from "@/components/integrations/device-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Range } from "@/components/ui/range";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import type { PlayersInfo } from "@/lib/integrations/types";

// Which of Spotify's players are in the list "Plays on", and how exactly another speaker keeps up with the HomePod
export function PlayersDialog({ url, onChanged }: { url: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<PlayersInfo | null>(null);
  const [drag, setDrag] = useState<{ ref: string; ms: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    let gone = false;
    fetch(url, { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null).then(j => { if (!gone && j) setInfo(j); });
    return () => { gone = true; };
  }, [open, url]);

  async function save(next: PlayersInfo, body: object, listed: boolean) {
    const before = info;
    setInfo(next);
    const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) { setInfo(before); failed((await res?.json().catch(() => null))?.error ?? "Couldn't save"); return; }
    if (listed) onChanged();
  }
  const list = (name: string, on: boolean) => {
    const players = info!.players.map(p => p.name === name ? { ...p, removed: !on } : p);
    save({ ...info!, players }, { removed: players.filter(p => p.removed).map(p => p.name) }, true);
  };
  const commit = () => {
    if (!drag || !info) return;
    const speakers = info.speakers.map(s => s.ref === drag.ref ? { ...s, later: drag.ms } : s);
    setDrag(null);
    save({ ...info, speakers }, { later: Object.fromEntries(speakers.map(s => [s.ref, s.later])) }, false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="icon" aria-label="Choose which players are listed" title="Choose which players are listed" className="shrink-0"><ListMusic className="h-4 w-4" /></Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Players</DialogTitle><DialogDescription>Turn off the ones you never play on from Tiberius, such as your phone. Spotify itself keeps them.</DialogDescription></DialogHeader>
        {!info ? <Spinner className="mx-auto my-4 h-5 w-5" /> : (
          <div className="flex flex-col gap-5">
            {info.players.length ? (
              <ul className="divide-y divide-border">
                {info.players.map(p => (
                  <li key={p.name}><label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-1.5 text-sm font-medium"><span className="min-w-0 wrap-anywhere">{p.name}</span><Switch checked={!p.removed} onCheckedChange={on => list(p.name, on)} /></label></li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">Spotify lists no player now. Open it on one.</p>}
            {info.speakers.length > 0 && (
              <section>
                <h3 className="font-semibold">Timing</h3>
                <p className="mb-2 text-sm text-muted-foreground">They play at the same moment. If you still hear an echo, move the slider while music plays, until it is gone.</p>
                {info.speakers.map(s => {
                  const ms = drag?.ref === s.ref ? drag.ms : s.later;
                  return (
                    <div key={s.ref} className="py-1.5">
                      <p className="mb-1 flex items-baseline justify-between gap-3 text-sm font-medium"><span className="min-w-0 wrap-anywhere">{s.name}</span><span className="shrink-0 font-normal tabular-nums text-muted-foreground">{ms ? `${Math.abs(ms)} ms ${ms > 0 ? "later" : "earlier"}` : "As it is"}</span></p>
                      <Range aria-label={`${s.name}: how much later`} aria-valuetext={`${ms} milliseconds`} min={-300} max={300} step={5} value={ms} onChange={e => setDrag({ ref: s.ref, ms: Number(e.target.value) })} onPointerUp={commit} onKeyUp={commit} onBlur={commit} className="w-full" />
                    </div>
                  );
                })}
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
