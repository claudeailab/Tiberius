"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Brain, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Switch } from "@/components/ui/switch";
import { MEMORY_LENGTH, type MemoryEntry, type MemoryPlace } from "@/lib/ai-chat/types";
import { pageTitle } from "@/lib/ui-conventions";
import { useServerState } from "@/lib/use-server-state";
import { cn } from "@/lib/utils";

const PLACES: Record<MemoryPlace, { href: string; every: string; others: string }> = {
  flow: { href: "/flows", every: "flow", others: "scenes and dashboards" },
  scene: { href: "/scenes", every: "scene", others: "flows and dashboards" },
  dashboard: { href: "/dashboards", every: "dashboard", others: "flows and scenes" },
};

// Beside the Add button of Flows, Scenes and Dashboards. count null: no AI is connected and nothing is remembered
export function MemoryButton({ place, count }: { place: MemoryPlace; count: number | null }) {
  if (count === null) return null;
  return (
    <Button asChild variant="outline" className="max-sm:h-9 max-sm:w-9 max-sm:px-0">
      <Link href={`${PLACES[place].href}/memory`} aria-label={`Memory: ${count}`} title={`What the AI follows in every ${PLACES[place].every}`}>
        <Brain className="h-4 w-4 text-brand sm:mr-1.5" /><span className="max-sm:hidden">Memory{count > 0 && <span className="ml-1.5 font-semibold text-brand">{count}</span>}</span>
      </Link>
    </Button>
  );
}

export async function saveMemory(place: MemoryPlace, id: number | null, to: { text: string; everywhere: boolean } | null): Promise<{ id: number } | null> {
  const res = await fetch(`/api/management/ai-memory${id ? `/${id}` : ""}`, { method: to ? id ? "PUT" : "POST" : "DELETE", ...(to && { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ place, ...to }) }) }).catch(() => null);
  const json = await res?.json().catch(() => null) as { id?: number; error?: string } | null;
  if (res?.ok || (!to && res?.status === 404)) return { id: id ?? json?.id ?? 0 };
  toast.error(json?.error ?? "Couldn't change the memory", { duration: 15000, closeButton: true });
  return null;
}

// What the AI follows in every flow, scene or dashboard: remembered from the chats, or written here. Changed in its card
export function MemoryPage({ place, initial }: { place: MemoryPlace; initial: MemoryEntry[] }) {
  const router = useRouter(), { href, every, others } = PLACES[place];
  const [entries, setEntries] = useServerState(initial);
  const [open, setOpen] = useState<number | null>(null);   // the one that is changed now; 0: a new one
  const [removing, setRemoving] = useState<number | null>(null);
  const back = () => (window.history.length > 1 ? router.back() : router.push(href));

  async function save(id: number, to: { text: string; everywhere: boolean }) {
    const done = await saveMemory(place, id || null, to);
    if (!done) return;
    setEntries(list => id ? list.map(e => e.id === id ? { ...e, ...to } : e) : [...list.filter(e => e.id !== done.id), { id: done.id, ...to, from: null }]);
    setOpen(null);
    router.refresh();
  }
  async function remove(e: MemoryEntry) {
    setRemoving(e.id);
    if (await saveMemory(place, e.id, null)) setEntries(list => list.filter(x => x.id !== e.id));
    setRemoving(null);
  }
  const add = <Button onClick={() => setOpen(0)} disabled={open === 0} aria-label="Add to Memory" className="ml-auto max-sm:h-9 max-sm:w-9 max-sm:px-0"><Plus className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Add to Memory</span></Button>;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="outline" onClick={back} className="max-md:hidden"><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Button>
        <h1 className={pageTitle}>Memory</h1>
        <span className="text-sm text-muted-foreground max-sm:order-last max-sm:w-full">What the AI follows in every {every}</span>
        {add}
      </div>
      {entries.length || open === 0 ? (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {open === 0 && <li className={cn(card, "items-stretch")}><Entry every={every} others={others} text="" everywhere={false} onSave={to => save(0, to)} onCancel={() => setOpen(null)} /></li>}
          {entries.map(e => (
            <li key={e.id} className={cn(card, open === e.id && "items-stretch")}>
              {open === e.id ? <Entry every={every} others={others} text={e.text} everywhere={e.everywhere} onSave={to => save(e.id, to)} onCancel={() => setOpen(null)} /> : (
                <>
                  <span className="min-w-0 flex-1 wrap-anywhere">{e.text}
                    <span className="mt-0.5 block text-xs text-muted-foreground">{e.from ? e.from.name ? `From ${e.from.name}` : `From a ${e.from.kind} that was removed` : "Added by hand"}{e.everywhere && ` · also for ${others}`}</span>
                  </span>
                  <span className="flex shrink-0">
                    <Button variant="ghost" size="icon" onClick={() => setOpen(e.id)} aria-label={`Change: ${e.text}`} title="Change" className="text-muted-foreground"><Pencil className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" onClick={() => remove(e)} loading={removing === e.id} aria-label={`Delete: ${e.text}`} title="Delete" className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : <EmptyState icon={Brain} title="Nothing remembered yet" description={`Tell the AI in a ${every} how you like things done, for example with “always” or “never”: it is kept here, and followed in every ${every}.`} />}
    </>
  );
}
const card = "ui-card flex min-w-0 items-center gap-2 rounded-xl border border-edge bg-card py-2.5 pl-4 pr-2 text-sm shadow-xs";

function Entry({ every, others, text: was, everywhere: all, onSave, onCancel }: { every: string; others: string; text: string; everywhere: boolean; onSave: (to: { text: string; everywhere: boolean }) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState(was);
  const [everywhere, setEverywhere] = useState(all);
  const [busy, setBusy] = useState(false);
  const save = async () => { if (!text.trim() || busy) return; setBusy(true); await onSave({ text: text.trim(), everywhere }); setBusy(false); };
  return (
    <form onSubmit={e => { e.preventDefault(); save(); }} className="flex min-w-0 flex-1 flex-col gap-3 py-1 pr-2">
      <textarea autoFocus rows={2} value={text} maxLength={MEMORY_LENGTH} onChange={e => setText(e.target.value)} aria-label="What the AI should remember" placeholder={`How you want it in every ${every}`}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } else if (e.key === "Escape") onCancel(); }}
        className="block w-full resize-none rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] [field-sizing:content] focus:border-ring focus:ring-[3px] focus:ring-ring/25" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2.5"><Switch checked={everywhere} onCheckedChange={setEverywhere} aria-label={`Also for ${others}`} />Also for {others}</label>
        <span className="ml-auto flex gap-2"><Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button><Button type="submit" size="sm" disabled={!text.trim()} loading={busy}>Save</Button></span>
      </div>
    </form>
  );
}
