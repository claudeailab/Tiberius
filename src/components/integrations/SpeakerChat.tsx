"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUp, Bookmark, Search, Square, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { useDateTime } from "@/components/DateTimeProvider";
import { failed } from "@/components/integrations/device-ui";
import { ConversationBar, ConversationButton, useConversation, type Spoken } from "@/components/voice/Conversation";
import { Dictate, LISTENING, added } from "@/components/voice/Dictate";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { TabActions } from "@/components/ui/tab-card";
import { useLive } from "@/lib/live-client";
import { cn } from "@/lib/utils";
import { MAX_TYPED, type Talk, type TalkLine, type VoiceEvent } from "@/lib/voice/types";

interface Asking { text: string; status: string; error?: string; confirm?: { id: string; what: string[] } }

// What was said to a speaker and what it answered, newest at the bottom, and a line to type in instead of speaking.
// problem: why it doesn't answer now
export function useTalk(address: string | null, speaker: string) {   // null: who may not talk to it has no chat
  const url = address ?? "", router = useRouter();
  const [talk, setTalk] = useState<Talk | null>(null);
  const [find, setFind] = useState("");
  const [asking, setAsking] = useState<Asking | null>(null);
  const running = useRef<AbortController | null>(null), round = useRef(0), looking = useRef("");

  const read = useCallback(async (more: { before?: number } = {}) => {
    if (!url) return;
    const mine = more.before ? round.current : ++round.current, words = looking.current;
    const query = new URLSearchParams({ ...(more.before ? { before: String(more.before) } : {}), ...(words ? { find: words } : {}) });
    const t = await fetch(`${url}&${query}`, { cache: "no-store" }).then(r => r.ok ? r.json() as Promise<Talk> : null).catch(() => null);
    if (!t || mine !== round.current) return;
    // Newer ones come under what was already read further back
    setTalk(was => {
      if (more.before) return was && { ...was, said: [...t.said, ...was.said], more: t.more };
      const first = t.said[0]?.id, older = !words && was && first ? was.said.filter(s => s.id < first) : [];
      const joins = older.length > 0 && t.more && was!.said.some(s => s.id >= first!);
      return joins ? { ...t, said: [...older, ...t.said], more: was!.more } : t;
    });
  }, [url]);

  useEffect(() => {
    looking.current = find.trim();
    const t = setTimeout(() => { read(); }, find ? 300 : 0);
    return () => clearTimeout(t);
  }, [find, read]);
  useEffect(() => () => running.current?.abort(), []);
  useLive("talk", m => { if (m.speaker === speaker && !running.current) read(); });
  useLive("connected", () => { if (!running.current) read(); });

  // aloud: said in a conversation. Gives what is read aloud of the answer
  async function ask(text: string, aloud?: true | string): Promise<Spoken> {
    const spoken: Spoken = { say: "" };
    if (running.current) return { say: "It still works on what was asked before. Ask again when that is finished", failed: true };
    const mine = running.current = new AbortController();
    let last: Asking = { text, status: "Thinking…" };
    const set = (f: Partial<Asking>) => { last = { ...last, ...f }; setAsking(last); };
    set({});
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, aloud }), signal: mine.signal });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "The AI didn't answer");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      for (;;) {
        const { value, done } = await reader.read(), lines = (rest + (value ?? "")).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) if (line) {
          const e = JSON.parse(line) as VoiceEvent;
          if (e.type === "status") set({ status: e.text });
          else if (e.type === "confirm") { spoken.say = `${e.what.join(", ")}?`; set({ confirm: { id: e.id, what: e.what } }); }
          else if (e.type === "answer") spoken.say = e.text;
          else if (e.type === "bye") spoken.bye = true;
          else if (e.type === "did" && e.failed.length) Object.assign(spoken, { say: e.failed.join(". "), failed: true });
          else if (e.type === "did" && typeof aloud === "string") spoken.say ||= `Done: ${e.done.join(", ")}`;
          else if (e.type === "error") { Object.assign(spoken, { say: e.error, failed: true }); set({ error: e.error }); }
        }
        if (done) break;
      }
    } catch (err) {
      set({ error: mine.signal.aborted ? "Stopped" : err instanceof Error && !/fetch|network|load failed/i.test(err.message) ? err.message : "The connection was lost. Send it again" });
      Object.assign(spoken, { say: mine.signal.aborted ? "" : last.error, failed: true });
    }
    // Answered: it is in what was said now. Otherwise it stays, with the reason
    await read();
    running.current = null;
    setAsking(last.error || last.confirm ? last : null);
    return spoken;
  }

  async function settle(yes: boolean) {
    const id = asking?.confirm?.id;
    if (!id || running.current) return;
    running.current = new AbortController();
    setAsking({ text: "", status: yes ? "Doing it…" : "" });
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, yes }) }).catch(() => null);
    if (!res?.ok) failed((await res?.json().catch(() => null))?.error ?? "It isn't known whether that was done. Look at its page");
    await read();
    running.current = null;
    setAsking(null);
  }

  async function forget(note?: string) {
    const res = await fetch(note === undefined ? url : `${url}&note=${encodeURIComponent(note)}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) { failed("It wasn't forgotten"); return false; }
    if (note === undefined) setAsking(null);
    await read();
    return true;
  }

  async function choose(change: { answers: string } | { patience: number }) {
    const thinks = talk?.thinks;
    if (!thinks) return false;
    setTalk(t => t && { ...t, thinks: { ...thinks, ...("answers" in change ? { value: change.answers, now: thinks.ais.find(a => a.value === change.answers)?.label ?? thinks.now } : change) } });
    const res = await fetch(`/api/management/integrations/${thinks.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }).catch(() => null);
    if (!res?.ok) failed((await res?.json().catch(() => null))?.error ?? "Couldn't save");
    else if ("patience" in change) router.refresh();   // the chats know it from the page around them
    await read();
    return !!res?.ok;
  }

  return { talk, find, setFind, asking, ask, settle, forget, choose, older: () => { const first = talk?.said[0]; if (talk?.more && first) read({ before: first.id }); }, stop: () => running.current?.abort(), dismiss: () => setAsking(null) };
}
export type SpeakerTalk = ReturnType<typeof useTalk>;

const bubble = "max-w-[85%] whitespace-pre-line rounded-2xl px-3.5 py-2 text-sm wrap-anywhere sm:max-w-[75%]";
const mine = cn(bubble, "self-end rounded-br-md bg-primary text-primary-foreground"), theirs = cn(bubble, "self-start rounded-bl-md bg-muted");
const small = "text-xs text-muted-foreground";

export function SpeakerChat({ chat, name, problem, hint, inline, className }: { chat: SpeakerTalk; name: string; problem?: string; hint: string; inline?: boolean; className?: string }) {
  const { formatDate, formatTime } = useDateTime();
  const edit = useMay()("devices:edit");
  const { talk, find, setFind, asking, ask, settle, forget, older, stop, dismiss } = chat;
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const talking = useConversation(ask, () => talk?.said ?? []);
  const [open, setOpen] = useState<"find" | "notes" | "forget" | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const said = talk?.said ?? [], notes = talk?.notes ?? [], waiting = !!asking && !asking.error && !asking.confirm;

  // One's own question is seen, wherever the chat was scrolled to (0 is its bottom)
  useEffect(() => { if (asking) list.current?.scrollTo({ top: 0 }); }, [asking]);
  // Not enough to scroll yet: more of what was said before
  const fill = (e: HTMLElement) => { if (e.scrollHeight + e.scrollTop - e.clientHeight < e.clientHeight / 2) older(); };

  const day = (s: TalkLine) => formatDate(s.at), today = formatDate(new Date());
  const about = (s: TalkLine) => [formatTime(s.at), s.role === "user" ? s.who && `typed by ${s.who}` : s.who].filter(Boolean).join(" · ");
  const send = () => { const t = text.trim(); if (!t || waiting) return; setText(""); setFind(""); setOpen(null); ask(t); };

  // Beside the tabs only their icons, until every tab's name fits
  const word = inline ? undefined : "@max-4xl:sr-only";
  const actions = (
    <>
      {notes.length > 0 && <Button size="sm" variant="outline" title="What it remembers" aria-label={`Remembers ${notes.length} ${notes.length === 1 ? "thing" : "things"}`} onClick={() => setOpen("notes")}><Bookmark className="mr-1.5 h-4 w-4" /><span className={cn("mr-1", word)}>Remembers</span>{notes.length}</Button>}
      {(said.length > 0 || find) && <Button size="sm" variant="outline" aria-pressed={open === "find"} aria-label="Search the chat" title="Search the chat" onClick={() => { setFind(""); setOpen(open === "find" ? null : "find"); }}><Search className="h-4 w-4" /></Button>}
      {edit && (said.length > 0 || notes.length > 0) && !find && <Button size="sm" variant="outline" title="Forget everything" onClick={() => setOpen("forget")}><Trash2 className="h-4 w-4" /><span className={cn("ml-1.5", word)}>Forget</span></Button>}
    </>
  );

  return (
    <div className={cn("flex min-h-0 flex-col gap-3 p-4", className)}>
      {inline ? <div className="-mb-1 flex shrink-0 justify-end gap-2 empty:hidden">{actions}</div> : <TabActions>{actions}</TabActions>}
      {open === "find" && <Input type="search" autoFocus value={find} onChange={e => setFind(e.target.value)} placeholder="Search what was said…" aria-label="Search what was said" className="shrink-0" />}
      {problem && <p className="shrink-0 text-sm text-warning wrap-anywhere">{problem}{/Integrations$/.test(problem) && <> · <Link href="/integrations" className="font-medium underline">Open</Link></>}</p>}

      {/* Its bottom is where it begins: older messages come in above without moving it */}
      <div ref={list} tabIndex={0} role="log" aria-label={`What was said to ${name}`} onScroll={e => fill(e.currentTarget)} className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40">
        <div className="flex flex-col gap-1.5">
          {talk && !said.length && !asking && <p className="py-6 text-center text-sm text-muted-foreground">{find ? "Nothing found." : hint}</p>}
          {said.map((s, n) => (
            <Fragment key={s.id}>
              {(!n || day(said[n - 1]) !== day(s)) && <p className={cn(small, "my-2 self-center rounded-full bg-muted px-3 py-0.5")}>{day(s) === today ? "Today" : day(s)}</p>}
              <p className={s.role === "user" ? mine : theirs}>{s.text}</p>
              <p className={cn(small, "mb-1.5 px-1 wrap-anywhere", s.role === "user" && "self-end")}>{about(s)}</p>
            </Fragment>
          ))}
          {asking?.confirm ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 text-sm font-medium wrap-anywhere">{asking.confirm.what.join(", ")}?</span>
              <Button size="sm" variant="outline" onClick={() => settle(false)}>No</Button><Button size="sm" onClick={() => settle(true)}>Yes, do it</Button>
            </div>
          ) : asking && (
            <>
              {asking.text && <p className={mine}>{asking.text}</p>}
              {asking.error ? <p className="flex items-center gap-2 text-sm text-destructive wrap-anywhere">{asking.error}<button type="button" onClick={dismiss} aria-label="Close" className="rounded p-0.5 hover:bg-accent"><X className="h-3.5 w-3.5" /></button></p>
                : asking.status && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner className="h-3.5 w-3.5" />{asking.status}</p>}
            </>
          )}
        </div>
      </div>

      {talk?.thinks && (talking.on ? <div className="shrink-0 rounded-xl border border-input bg-card p-1.5"><ConversationBar talk={talking} /></div> : (
        <form onSubmit={e => { e.preventDefault(); send(); }} className="flex shrink-0 items-end gap-1.5 rounded-xl border border-input bg-card p-1.5 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/25">
          <textarea value={text} rows={1} maxLength={MAX_TYPED} onChange={e => setText(e.target.value)} aria-label={`Type to ${name}`} placeholder={listening ? LISTENING : "Type instead of speaking…"} enterKeyHint="send"
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            className="block max-h-32 min-h-8 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground" />
          <Dictate onListening={setListening} onWords={words => setText(t => added(t, words, MAX_TYPED))} className="h-8 w-8 shrink-0 rounded-full max-md:h-8 max-md:w-8" />
          {!waiting && <ConversationButton talk={talking} className="h-8 w-8 shrink-0 rounded-full max-md:h-8 max-md:w-8" />}
          {waiting ? <Button type="button" size="icon" variant="outline" onClick={stop} aria-label="Stop" className="h-8 w-8 shrink-0 rounded-full max-md:h-8 max-md:w-8"><Square className="h-3.5 w-3.5" /></Button>
            : <Button type="submit" size="icon" disabled={!text.trim()} aria-label="Send" className="h-8 w-8 shrink-0 rounded-full max-md:h-8 max-md:w-8"><ArrowUp className="h-4 w-4" /></Button>}
        </form>
      ))}

      <Dialog open={open === "notes" && notes.length > 0} onOpenChange={o => { if (!o) setOpen(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>What it remembers</DialogTitle><DialogDescription>What you told it to keep to. It follows this in every answer.</DialogDescription></DialogHeader>
          <ul className="divide-y divide-border text-sm">
            {notes.map(n => <li key={n} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 wrap-anywhere">{n}</span>{edit && <Button size="icon" variant="ghost" className="shrink-0" aria-label={`Forget: ${n}`} title="Forget" onClick={() => forget(n)}><X className="h-4 w-4" /></Button>}</li>)}
          </ul>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={open === "forget"} onOpenChange={o => { if (!o) setOpen(null); }} title="Forget everything?" description={`This chat, and all that ${name} remembers, is deleted.`} action="Forget" busy={busy}
        onConfirm={async () => { setBusy(true); const ok = await forget(); setBusy(false); if (ok) { setOpen(null); toast.success("Forgotten"); } }} />
    </div>
  );
}
