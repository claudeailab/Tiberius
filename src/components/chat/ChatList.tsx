"use client";

import { useEffect, useState } from "react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal, Pencil, Search, SquarePen, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useDateTime } from "@/components/DateTimeProvider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { CHAT_NAME, type ChatCard } from "@/lib/chat/types";
import { readPage } from "@/lib/page-memory";
import { menuContent, menuItem } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

const ACT = [{ act: "rename", label: "Rename", icon: Pencil }, { act: "delete", label: "Delete", icon: Trash2 }] as const;

// The person's chats, newest first: beside the open one from lg, below that in a window (ChatScreen). open: its id
export function ChatList({ chats, open, onOpen, onNew, onDeleted }: { chats: ChatCard[]; open: string; onOpen: (id: string) => void; onNew: () => void; onDeleted: (id: string) => void }) {
  const { formatRecent } = useDateTime();
  const [find, setFind] = useState("");
  const [found, setFound] = useState<{ words: string; ids: string[] } | null>(null);
  const [doing, setDoing] = useState<{ act: "rename" | "delete"; chat: ChatCard; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const words = find.trim();

  // The names are here; what was said is looked through by the server
  useEffect(() => {
    if (!words) return;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      const r = await fetch(`/api/chat?find=${encodeURIComponent(words)}`, { cache: "no-store", signal: stop.signal }).then(r => r.ok ? r.json() as Promise<{ found: string[] }> : null).catch(() => null);
      if (r) setFound({ words, ids: r.found });
    }, 250);
    return () => { clearTimeout(t); stop.abort(); };
  }, [words]);
  const known = found?.words === words, shown = !words ? chats : chats.filter(c => c.name.toLowerCase().includes(words.toLowerCase()) || (known && found.ids.includes(c.id)));

  async function act() {
    if (!doing) return;
    const { act, chat, name } = doing;
    setBusy(true);
    const res = await fetch(`/api/chat/${chat.id}`, act === "delete" ? { method: "DELETE" } : { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }).catch(() => null);
    if (!res?.ok) { setBusy(false); toast.error((await res?.json().catch(() => null))?.error ?? `Couldn't ${act} the chat`); return; }
    if (act === "delete") onDeleted(chat.id);
    await readPage("chat");
    setBusy(false);
    setDoing(null);
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={onNew} className="shrink-0 justify-start"><SquarePen className="mr-2 h-4 w-4" />New chat</Button>
      {chats.length > 0 && (
        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Search chats" aria-label="Search chats" className="pl-9" />
        </div>
      )}
      <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1" aria-label="Your chats">
        {shown.map(c => (
          <li key={c.id} className={cn("group flex shrink-0 items-center rounded-lg transition-colors hover:bg-accent", c.id === open && "bg-accent")}>
            <button type="button" onClick={() => onOpen(c.id)} aria-current={c.id === open || undefined} title={formatRecent(c.used)} className={cn("min-w-0 flex-1 py-2 pl-2.5 text-left text-sm wrap-anywhere", c.id === open && "font-medium")}>{c.name}</button>
            {c.working && <Spinner className="ml-1.5 h-3.5 w-3.5 shrink-0 text-brand" />}
            <DropdownMenuPrimitive.Root modal={false}>
              <DropdownMenuPrimitive.Trigger aria-label={`Rename or delete ${c.name}`} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 data-[state=open]:text-foreground">
                <MoreHorizontal className="h-4 w-4" />
              </DropdownMenuPrimitive.Trigger>
              <DropdownMenuPrimitive.Portal>
                <DropdownMenuPrimitive.Content align="end" sideOffset={4} collisionPadding={16} className={cn(menuContent, "min-w-36")}>
                  {ACT.map(({ act, label, icon: Icon }) => (
                    <DropdownMenuPrimitive.Item key={act} onSelect={() => setDoing({ act, chat: c, name: c.name })} className={cn(menuItem, act === "delete" && "text-destructive")}><Icon className="h-4 w-4" />{label}</DropdownMenuPrimitive.Item>
                  ))}
                </DropdownMenuPrimitive.Content>
              </DropdownMenuPrimitive.Portal>
            </DropdownMenuPrimitive.Root>
          </li>
        ))}
        {words && !shown.length && <li className="px-2.5 py-2 text-sm text-muted-foreground">{known ? "Nothing found" : "Searching…"}</li>}
      </ul>

      <ConfirmDialog open={doing?.act === "delete"} onOpenChange={o => { if (!o) setDoing(null); }} title={`Delete ${doing?.chat.name}?`} description="All that was said in it is deleted. What was done stays as it is." action="Delete chat" busy={busy} onConfirm={act} />
      <Dialog open={doing?.act === "rename"} onOpenChange={o => { if (!o) setDoing(null); }}>
        <DialogContent>
          <form onSubmit={e => { e.preventDefault(); void act(); }} className="contents">
            <DialogHeader><DialogTitle>Rename chat</DialogTitle><DialogDescription className="sr-only">Its name in the list</DialogDescription></DialogHeader>
            <Input value={doing?.name ?? ""} maxLength={CHAT_NAME} onChange={e => setDoing(d => d && { ...d, name: e.target.value })} aria-label="Name" autoFocus />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDoing(null)}>Cancel</Button>
              <Button type="submit" loading={busy} disabled={!doing?.name.trim()}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
