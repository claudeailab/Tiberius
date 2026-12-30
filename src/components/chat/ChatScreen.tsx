"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BatteryWarning, CloudDownload, History, MessagesSquare, ShieldAlert, Sparkles, SquarePen, Workflow } from "lucide-react";
import { useMay } from "@/components/AccessProvider";
import { AiChat, useAiChat } from "@/components/ai/AiChat";
import { isAsked, takeQuestion } from "@/components/chat/ask";
import { ChatList } from "@/components/chat/ChatList";
import { paged } from "@/components/paged";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { CHAT_NAME, type ChatCard, type ChatTalk } from "@/lib/chat/types";
import type { AiChoice } from "@/lib/integrations/types";
import { readPage } from "@/lib/page-memory";
import { pageTitle } from "@/lib/ui-conventions";

const ASK = [
  { icon: ShieldAlert, text: "Check the whole system and tell me what needs attention" },
  { icon: Workflow, text: "Look through all my flows for conflicts and mistakes" },
  { icon: CloudDownload, text: "Update the firmware of every device that has an update" },
  { icon: BatteryWarning, text: "Which batteries are low, and which devices are offline?" },
];
const LOOKS = 2500;   // ms: how often an answer the server is giving is looked at
const COLUMN = "mx-auto w-full max-w-4xl";

// A chat's id, before it has been kept. Not randomUUID(), which only an HTTPS address has
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), n => (n % 36).toString(36)).join("");
// For as long as Tiberius is open in this browser tab: which chat was open, and what each showed last
let last: string | null = null;
const talks = new Map<string, ChatTalk>();

// Automations → Chat: the AI that can do everything in Tiberius, in as many chats as the person likes. The open one is in the
// address (?id=); without it, it is a new one, kept with its first question
function Chat({ chats, ais }: { chats: ChatCard[]; ais: AiChoice[] }) {
  const connects = useMay()("integrations:edit"), param = useSearchParams().get("id");
  const [fresh, setFresh] = useState(newId);
  const [asked, setAsked] = useState<ChatCard | null>(null);   // a new one, until the list has it
  const [listed, setListed] = useState(false);
  const id = param ?? fresh, all = asked && !chats.some(c => c.id === asked.id) ? [asked, ...chats] : chats;

  const go = useCallback((to: string | null, replace = false) => {
    if (!to) setFresh(newId());
    last = to;
    history[replace ? "replaceState" : "pushState"](null, "", to ? `/chat?id=${to}` : "/chat");
    setListed(false);
  }, []);
  // Back from another page: the chat that was open, unless that page has a question (ask.ts)
  useEffect(() => { if (!param && last && !isAsked()) history.replaceState(null, "", `/chat?id=${last}`); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { last = param; }, [param]);
  useEffect(() => {
    const back = () => { if (!new URLSearchParams(location.search).has("id")) setFresh(newId()); };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  const works = all.some(c => c.working);
  useEffect(() => {
    if (!works) return;
    const look = setInterval(() => void readPage("chat"), LOOKS);
    return () => clearInterval(look);
  }, [works]);

  const asks = (text: string) => {
    if (chats.some(c => c.id === id)) return;
    setAsked({ id, name: text.replace(/\s+/g, " ").slice(0, CHAT_NAME), used: new Date().toISOString(), working: true });
    if (!param) go(id, true);
  };
  const list = <ChatList chats={all} open={id} onOpen={to => { if (to === id) setListed(false); else go(to); }} onNew={() => go(null)} onDeleted={gone => { talks.delete(gone); if (gone === id) go(null, true); }} />;

  return (
    <>
      <div className="mb-3 flex shrink-0 items-center gap-2">
        <h1 className={`${pageTitle} min-w-0 flex-1`}>Chat</h1>
        {ais.length > 0 && <>
          {all.length > 0 && <Button type="button" variant="outline" size="icon" onClick={() => setListed(true)} aria-label="Your chats" title="Your chats" className="lg:hidden"><History className="h-4 w-4" /></Button>}
          {!!param && <Button type="button" variant="outline" size="icon" onClick={() => go(null)} aria-label="New chat" title="New chat" className="lg:hidden"><SquarePen className="h-4 w-4" /></Button>}
        </>}
      </div>
      {ais.length ? (
        <div className="flex min-h-0 flex-1 gap-5">
          <div className="flex w-60 shrink-0 flex-col gap-2 border-r pr-4 max-lg:hidden 2xl:w-72">{list}</div>
          <Talk key={id} id={id} isNew={!param} ais={ais} onAsk={asks} onDone={() => setAsked(null)} onGone={() => go(null, true)} />
          <Dialog open={listed} onOpenChange={setListed}>
            <DialogContent>
              <DialogHeader><DialogTitle>Your chats</DialogTitle><DialogDescription className="sr-only">Open, rename or delete one</DialogDescription></DialogHeader>
              <div className="flex max-h-[65dvh] min-h-0 flex-col gap-2">{list}</div>
            </DialogContent>
          </Dialog>
        </div>
      ) : <EmptyState icon={MessagesSquare} title="It needs an AI" description="Connect Anthropic (Claude) or OpenAI (ChatGPT) in Integrations. Then ask here for anything in Tiberius."
        action={connects && <Button asChild><Link href="/integrations"><Sparkles className="mr-1.5 h-4 w-4" />Integrations</Link></Button>} />}
    </>
  );
}

// One chat. What it showed last is there at once, and read again behind it. onAsk: a question was sent; onDone: answered;
// onGone: it was deleted, or is somebody else's
interface TalkProps { id: string; ais: AiChoice[]; onAsk: (text: string) => void; onDone: () => void }
function Talk({ isNew, onGone, ...own }: TalkProps & { isNew: boolean; onGone: () => void }) {
  const { id } = own;
  const [begins] = useState(isNew);
  const [talk, setTalk] = useState<ChatTalk | null>(() => begins ? { said: [], working: null } : talks.get(id) ?? null);
  const read = useCallback(() => fetch(`/api/chat/${id}`, { cache: "no-store" }).then(async res => {
    if (res.ok) { const now = await res.json() as ChatTalk; talks.set(id, now); setTalk(now); }
    return res.status;
  }).catch(() => 0), [id]);
  const onStatus = useEffectEvent((status: number) => { if (status === 404) onGone(); });
  useEffect(() => { if (!begins) void read().then(onStatus); }, [begins, read]);
  return talk ? <Open {...own} isNew={begins} talk={talk} read={read} /> : <Spinner className="mx-auto mt-24 h-6 w-6 text-muted-foreground" />;
}

// talk.working: an answer the server is giving, asked for before this page was opened (again), or before the connection was lost
function Open({ id, ais, isNew, talk: { said, working }, read, onAsk, onDone }: TalkProps & { isNew: boolean; talk: ChatTalk; read: () => Promise<unknown> }) {
  const own = useAiChat({ place: "chat", url: `/api/chat/${id}`, said, ais, now: () => ({}), onResult: () => {}, goesOn: () => { onDone(); void read(); void readPage("chat"); } });
  const ask: typeof own.ask = (text, ...more) => { if (!own.status) onAsk(text); return own.ask(text, ...more); };
  const away = !!working && !own.status;
  useEffect(() => {
    if (!away) return;
    const look = setInterval(() => void read(), LOOKS);
    return () => clearInterval(look);
  }, [away, read]);
  const begin = useEffectEvent(() => { const q = takeQuestion(); if (q) void ask(q); });
  useEffect(() => { if (isNew) { const t = setTimeout(() => begin()); return () => clearTimeout(t); } }, [isNew]);
  const chat = { ...own, ask, ...(away && { messages: [...own.messages, { role: "user" as const, text: working.text }], status: working.status }) };

  return (
    <AiChat chat={chat} column={COLUMN} className="flex-1" intro={
      <div className="flex flex-col gap-4 pt-2 md:pt-8">
        <p className="text-base text-muted-foreground">It knows and can do everything in Tiberius: ask, or tell it what you want done.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {ASK.map(({ icon: Icon, text }) => (
            <button key={text} type="button" onClick={() => ask(text)} className="flex items-center gap-3 rounded-xl border border-edge bg-card px-3.5 py-3 text-left shadow-xs transition-colors hover:bg-accent">
              <Icon className="h-5 w-5 shrink-0 text-brand" />{text}
            </button>
          ))}
        </div>
      </div>
    } />
  );
}
export const ChatScreen = paged("chat", Chat, "Chat");
