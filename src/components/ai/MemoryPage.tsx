"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Brain, Pencil, Plus, Trash2 } from "lucide-react";
import { useMay } from "@/components/AccessProvider";
import { ConfigurationTop } from "@/components/automations/ConfigurationTop";
import { paged } from "@/components/paged";
import { TopButton } from "@/components/ui/page-top";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Segmented } from "@/components/ui/segmented";
import { MEMORY_LENGTH, MEMORY_PLACES, type MemoryEntry, type MemoryPlace } from "@/lib/ai-chat/types";
import { ANY_AI } from "@/lib/integrations/types";
import { useServerState } from "@/lib/use-server-state";
import { cn } from "@/lib/utils";

type Where = MemoryPlace | "all";
const WHERE: Record<Where, string> = { all: "Everywhere", flow: "Flows", scene: "Scenes", dashboard: "Dashboards" };

export async function saveMemory(place: MemoryPlace, id: number | null, to: { text: string; everywhere: boolean } | null): Promise<{ id: number } | null> {
  const res = await fetch(`/api/management/ai-memory${id ? `/${id}` : ""}`, { method: to ? id ? "PUT" : "POST" : "DELETE", ...(to && { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ place, ...to }) }) }).catch(() => null);
  const json = await res?.json().catch(() => null) as { id?: number; error?: string } | null;
  if (res?.ok || (!to && res?.status === 404)) return { id: id ?? json?.id ?? 0 };
  toast.error(json?.error ?? "Couldn't change the memory", { duration: 15000, closeButton: true });
  return null;
}

// What the AI follows in every flow, scene or dashboard: remembered from the chats, or written here. Changed in its card
function MemoryPage({ entries: initial }: { entries: MemoryEntry[] }) {
  const router = useRouter(), may = useMay();
  const mine = MEMORY_PLACES.filter(p => may(`${p}s:edit`)), places: Where[] = ["all", ...mine];   // where this person may write
  const [entries, setEntries] = useServerState(initial);
  const [open, setOpen] = useState<number | null>(null);   // the one that is changed now; 0: a new one
  const [removing, setRemoving] = useState<number | null>(null);

  async function save(id: number, { text, place }: { text: string; place: Where }) {
    const everywhere = place === "all", done = await saveMemory(everywhere ? mine[0] : place, id || null, { text, everywhere });
    if (!done) return;
    setEntries(list => id ? list.map(e => e.id === id ? { ...e, text, place, everywhere } : e) : [...list.filter(e => e.id !== done.id), { id: done.id, text, place, everywhere, from: null }]);
    setOpen(null);
    router.refresh();
  }
  async function remove(e: MemoryEntry) {
    setRemoving(e.id);
    if (await saveMemory(mine[0], e.id, null)) setEntries(list => list.filter(x => x.id !== e.id));
    setRemoving(null);
  }

  return (
    <>
      <ConfigurationTop open="Memory" actions={<TopButton icon={Plus} label="Add to Memory" primary tight onClick={() => setOpen(0)} disabled={open === 0} />} />
      {entries.length || open === 0 ? (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {open === 0 && <li className={cn(card, "items-stretch")}><Entry places={places} text="" place="all" onSave={to => save(0, to)} onCancel={() => setOpen(null)} /></li>}
          {entries.map(e => (
            <li key={e.id} className={cn(card, open === e.id && "items-stretch")}>
              {open === e.id ? <Entry places={places} text={e.text} place={e.place} onSave={to => save(e.id, to)} onCancel={() => setOpen(null)} /> : (
                <>
                  <span className="min-w-0 flex-1 wrap-anywhere">{e.text}
                    <span className="mt-0.5 block text-xs text-muted-foreground"><span className="font-medium text-foreground">{WHERE[e.place]}</span> · {e.from ? e.from.name ? `from ${e.from.name}` : `from a ${e.from.kind} that was removed` : "added by hand"}</span>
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
      ) : <EmptyState icon={Brain} title="Nothing remembered yet" description={`Tell the AI in a flow, a scene or a dashboard how you like things done, for example with “always” or “never”: it is kept here, and followed in every new one. It needs ${ANY_AI} in Integrations.`} />}
    </>
  );
}
const card = "ui-card flex min-w-0 items-center gap-2 rounded-xl border border-edge bg-card py-2.5 pl-4 pr-2 text-sm shadow-xs";

function Entry({ places, text: was, place: at, onSave, onCancel }: { places: Where[]; text: string; place: Where; onSave: (to: { text: string; place: Where }) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState(was);
  const [place, setPlace] = useState(at);
  const [busy, setBusy] = useState(false);
  const save = async () => { if (!text.trim() || busy) return; setBusy(true); await onSave({ text: text.trim(), place }); setBusy(false); };
  return (
    <form onSubmit={e => { e.preventDefault(); save(); }} className="flex min-w-0 flex-1 flex-col gap-3 py-1 pr-2">
      <textarea autoFocus rows={2} value={text} maxLength={MEMORY_LENGTH} onChange={e => setText(e.target.value)} aria-label="What the AI should remember" placeholder="How you always want it"
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } else if (e.key === "Escape") onCancel(); }}
        className="block w-full resize-none rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] [field-sizing:content] focus:border-ring focus:ring-[3px] focus:ring-ring/25" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented wrap value={place} onChange={setPlace} options={places.map(p => ({ value: p, label: WHERE[p] }))} />
        <span className="ml-auto flex gap-2"><Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button><Button type="submit" size="sm" disabled={!text.trim()} loading={busy}>Save</Button></span>
      </div>
    </form>
  );
}

export const MemoryScreen = paged("memory", MemoryPage, "Memory");
