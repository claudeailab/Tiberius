"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Mic, MicOff, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PATIENCE } from "@/lib/integrations/types";
import { cn } from "@/lib/utils";
import { isEcho, reader, type Reader } from "./aloud";
import { NEEDS, VoicesNow } from "./Dictate";
import { openEar, type Ear, type Turn } from "./ear";
import { liveFailed, liveMay, openLive, type Line, type Live, type Spoken } from "./live";
import { chime, keepAwake, micProblem, soundOver } from "./record";

export type { Spoken };
type Phase = "off" | "starting" | "listening" | "thinking" | "speaking";

// Why a live conversation is over, when the person didn't end it
export const OVER = { silence: "The conversation ended: nobody said anything", bye: "", lost: "The conversation ended: the connection was lost", limit: "The conversation reached its longest time. Start a new one" };

// Talking with a chat, hands-free, until the person ends it or says nothing for as long as is chosen in the voice integration.
// With ChatGPT's voice or OpenAI Voice both talk freely (live.ts). With ElevenLabs, or when the other doesn't start, it writes
// down what is said while it is said, sends it once they have finished, and reads the answer aloud while it is still being
// written; whoever speaks meanwhile interrupts it (ear.ts, aloud.ts). ask: sends it, and
// gives the answer when that is complete, and what there is of it to soFar; aloud: what goes with it (voice/types.ts). before:
// what the chat has already
export function useConversation(ask: (text: string, aloud: true | string, soFar?: (text: string) => void) => Promise<Spoken>, before: () => Line[]) {
  const voices = useContext(VoicesNow), talks = voices?.talks ?? null, writes = !!voices?.writes, patience = voices?.patience ?? PATIENCE;
  const [phase, setPhase] = useState<Phase>("off"), [heard, setHeard] = useState(""), [muted, setMuted] = useState(false), [free, setFree] = useState(false);   // free: both talk at the same time
  const context = useRef<AudioContext | null>(null), ear = useRef<Ear | null>(null), turn = useRef<Turn | null>(null), aloud = useRef<Reader | null>(null), asking = useRef<AbortController | null>(null), awake = useRef<(() => void) | null>(null);
  const live = useRef<Live | null>(null);
  const round = useRef(0), orb = useRef<HTMLButtonElement>(null), latest = useRef({ ask, before });
  useEffect(() => { latest.current = { ask, before }; });

  const quit = useCallback(() => {
    round.current++;
    ear.current?.close();
    asking.current?.abort();
    aloud.current?.stop();
    awake.current?.();
    live.current?.end();
    live.current = null;
    ear.current = turn.current = aloud.current = asking.current = awake.current = null;
  }, []);
  const end = useCallback(() => {
    quit();
    context.current?.suspend().catch(() => {});
    soundOver();
    setPhase("off");
  }, [quit]);

  const start = useCallback(async () => {
    if (!talks) { toast.error("Nothing can listen yet", { description: NEEDS }); return; }
    const mine = ++round.current, on = () => mine === round.current;
    const level = (n: number) => orb.current?.style.setProperty("--level", (n * 0.4).toFixed(2));
    setHeard("");
    setMuted(false);
    setPhase("starting");
    const sound = context.current ??= new AudioContext();
    sound.resume().catch(() => {});
    try {
      const both = talks === "live" && (!writes || liveMay());
      setFree(both);
      if (both) try {
        const going = asking.current = new AbortController();
        const talk = await openLive(sound, (text, said) => latest.current.ask(text, said), latest.current.before(), {
          phase: p => { if (on()) setPhase(p); }, lines: l => { if (on()) setHeard(l.at(-1)?.text.trim() ?? ""); }, level,
          over: why => { if (!on()) return; live.current = null; if (OVER[why]) toast(OVER[why]); end(); },
        }, going.signal, patience * 1000);
        if (on()) live.current = talk; else talk.end();
        return;
      } catch (err) {
        if (!on()) return;
        if (err instanceof DOMException) throw new Error(micProblem(err));
        if (!writes) throw err;
        liveFailed();
        setFree(false);
        toast("Another voice goes on", { description: err instanceof Error ? err.message : undefined });
      }
      const listens = await openEar(sound, level, true);
      if (!on()) { listens.close(); return; }
      ear.current = listens;
      awake.current = keepAwake();
      const signal = (asking.current = new AbortController()).signal;
      let since = Date.now(), next = "";   // when something was last said; what was said while it spoke
      while (on()) {
        let words = next;
        next = "";
        if (!words) {
          setPhase("listening");
          setHeard("");
          const t = turn.current = listens.listen({ nothing: Math.max(1000, patience * 1000 - (Date.now() - since)), on: w => { if (on()) setHeard(w); } }), said = await t.words;
          if (!on()) return;
          if (said === null) { toast(OVER.silence); break; }
          if (!said) continue;                                          // a noise is no reason to end it
          words = said;
        }
        setHeard(words);
        setPhase("thinking");
        let wrong = "";
        const reads = aloud.current = reader(sound, async text => {
          const res = await fetch("/api/voice/say", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal }).catch(() => null);
          if (res?.ok) return res.arrayBuffer();
          if (!signal.aborted) wrong = (await res?.json().catch(() => null))?.error ?? "The answer couldn't be read aloud";
          return null;
        }, () => { if (on()) setPhase("speaking"); });
        const answer = latest.current.ask(words, true, text => reads.more(text)), heardAll = answer.then(did => { reads.more(did.say, true); return reads.over; });
        // Whoever speaks meanwhile is heard. The work goes on: what they said comes after it
        let own = true;
        const interrupts = (async () => {
          while (on() && own) {
            const t = turn.current = listens.listen({ nothing: Infinity, firm: true, on: w => { if (on() && !isEcho(w, reads.said(), true)) setHeard(next ? `${next} ${w}` : w); } });
            if (!await t.began || !on()) return;
            reads.pause();
            setPhase("listening");
            const more = await t.words ?? "";
            if (!on()) return;
            if (more && !isEcho(more, reads.said())) { next = next ? `${next} ${more}` : more; setHeard(next); setPhase("thinking"); reads.stop(); own = false; return; }
            setHeard(words);
            setPhase(reads.said() ? "speaking" : "thinking");
            reads.go();
          }
        })();
        await heardAll;
        own = false;
        if (!turn.current?.speaks()) turn.current?.drop();   // else somebody is just saying something
        await interrupts;
        const did = await answer;
        if (!on()) return;
        if (wrong) toast.error(wrong);
        if (!reads.said() && !next) { chime(sound, did.failed ? "failed" : "done", true); await new Promise(r => setTimeout(r, 500)); }
        if (did.bye && !next) break;
        since = Date.now();
      }
    } catch (err) {
      if (on()) toast.error(err instanceof Error ? err.message : "The microphone didn't start", { duration: 10_000, closeButton: true });
    }
    if (on()) end();
  }, [talks, writes, patience, end]);

  useEffect(() => {
    const hidden = () => { if (document.hidden && round.current && context.current?.state === "running") end(); };   // never listening unseen
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); quit(); context.current?.close().catch(() => {}); context.current = null; };
  }, [end, quit]);

  const orbIs = useCallback((e: HTMLButtonElement | null) => { orb.current = e; }, []);   // the loudness goes straight to it
  // The round button: in a live conversation the microphone on or off; else it sends at once what was said, or ends what is
  // being read so that it listens
  const press = () => { if (free) { live.current?.mute(!muted); setMuted(!muted); } else if (phase === "listening") turn.current?.send(); else if (phase === "speaking") aloud.current?.stop(); };
  return { on: phase !== "off", shown: voices !== null, live: free, muted, phase, heard, start, end, press, orbIs };
}
export type Conversing = ReturnType<typeof useConversation>;

export function ConversationButton({ talk, className }: { talk: Conversing; className?: string }) {
  if (!talk.shown) return null;
  return <Button type="button" size="icon" variant="ghost" onClick={talk.start} aria-label="Start a conversation" title="Conversation: talk, and hear the answers" className={className}><AudioLines className="h-4 w-4" /></Button>;
}

const SAYS: Record<Exclude<Phase, "off">, [string, string]> = {
  starting: ["One moment…", ""], listening: ["Listening…", "Just talk"], thinking: ["Thinking…", ""], speaking: ["Speaking…", "Talk to interrupt it"],
};
const LIVE = { ...SAYS, listening: ["Listening…", "Just talk"], thinking: ["Working on it…", "You can go on talking"], speaking: ["Speaking…", "Interrupt it whenever you like"] } as typeof SAYS;

// In place of the message box while it lasts
export function ConversationBar({ talk }: { talk: Conversing }) {
  const { live, muted, phase, heard, orbIs, press, end } = talk;
  if (phase === "off") return null;
  const [title, hint] = muted ? ["Microphone off", "Press the button to talk"] : (live ? LIVE : SAYS)[phase], listening = live ? phase !== "starting" && !muted : phase === "listening", works = phase === "starting" || !live && phase === "thinking";
  const does = works ? title : live ? muted ? "Turn the microphone on" : "Turn the microphone off" : listening ? "Send now" : "Stop reading, and listen", said = live ? !muted && heard : phase !== "speaking" && heard;
  const Icon = live ? muted ? MicOff : Mic : listening ? ArrowUp : Mic;
  return (
    <div className="flex w-full items-center gap-4 p-2">
      <button ref={orbIs} type="button" onClick={press} disabled={works} data-listening={listening || undefined} aria-label={does} title={does} aria-pressed={live && !works ? !muted : undefined}
        className={cn("voice-orb press flex h-12 w-12 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40", listening ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
        {works ? <Spinner className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
      </button>
      <div aria-live="polite" className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{title}</p>
        {/* What is said grows at its end: that is what is seen */}
        {(said || hint) && <div className="flex max-h-[4lh] flex-col justify-end overflow-hidden"><p className={cn("wrap-anywhere", !said && "text-muted-foreground")}>{said || hint}</p></div>}
      </div>
      <Button type="button" variant="outline" onClick={end} className="shrink-0"><Square className="mr-1.5 h-3.5 w-3.5" />End</Button>
    </div>
  );
}
