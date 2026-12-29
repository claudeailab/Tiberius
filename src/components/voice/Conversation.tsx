"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Mic, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { Ready } from "./Dictate";
import { chime, micProblem, play, record, soundOver, writeDown, type Recording } from "./record";

// What came of what was said. say: its words; without them a short sound says whether it worked. bye: the person ended it
export interface Spoken { say: string; failed?: boolean; bye?: boolean }
type Phase = "off" | "listening" | "writing" | "thinking" | "speaking";
const QUIET = 1500, NOTHING = 12_000, LONGEST = 60;

// Talking with a chat, hands-free: it listens, sends what was said once it is quiet, reads the answer aloud and listens
// again, until the person ends it or says nothing. ask: sends it, and gives the answer when that is complete
export function useConversation(ask: (text: string) => Promise<Spoken>) {
  const ready = useContext(Ready);
  const [phase, setPhase] = useState<Phase>("off"), [heard, setHeard] = useState("");
  const context = useRef<AudioContext | null>(null), recording = useRef<Recording | null>(null), asking = useRef<AbortController | null>(null), silence = useRef<(() => void) | null>(null);
  const round = useRef(0), orb = useRef<HTMLButtonElement>(null), latest = useRef(ask);
  useEffect(() => { latest.current = ask; });

  const quit = useCallback(() => {
    round.current++;
    recording.current?.cancel();
    asking.current?.abort();
    silence.current?.();
    recording.current = asking.current = silence.current = null;
  }, []);
  const end = useCallback(() => {
    quit();
    context.current?.suspend().catch(() => {});
    soundOver();
    setPhase("off");
  }, [quit]);

  const start = useCallback(async () => {
    if (!ready) { toast.error("A conversation needs ElevenLabs", { description: "Connect it in Integrations, then talk with every chat" }); return; }
    const mine = ++round.current, on = () => mine === round.current;
    setHeard("");
    setPhase("listening");
    const sound = context.current ??= new AudioContext();
    sound.resume().catch(() => {});
    try {
      while (on()) {
        setPhase("listening");
        const r = await record(sound, level => orb.current?.style.setProperty("--level", (level * 0.4).toFixed(2)), { longest: LONGEST, quiet: QUIET, nothing: NOTHING });
        if (!on()) { r.cancel(); return; }
        recording.current = r;
        const said = await r.sound;
        if (!on()) return;
        recording.current = null;
        if (!said) { toast("The conversation ended: nothing was said"); break; }
        setPhase("writing");
        const going = asking.current = new AbortController();
        // A noise that was no speech is no reason to end it
        const words = await writeDown(said, going.signal).catch((err: Error) => { if (err.message === "Nothing was heard") return ""; throw err; });
        if (!on()) return;
        if (!words) continue;
        setHeard(words);
        setPhase("thinking");
        const did = await latest.current(words);
        if (!on()) return;
        setPhase("speaking");
        const res = did.say ? await fetch("/api/voice/say", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: did.say }), signal: going.signal }).catch(() => null) : null;
        if (!on()) return;
        if (res?.ok) {
          const mp3 = await res.arrayBuffer();
          await new Promise<void>(over => {
            silence.current = over;   // stopped before it began
            play(sound, mp3, over).then(stop => { if (on() && silence.current === over) silence.current = stop; else stop(); }, () => over());
          });
          silence.current = null;
        } else {
          if (res) toast.error((await res.json().catch(() => null))?.error ?? "The answer couldn't be read aloud");
          if (on()) { chime(sound, did.failed ? "failed" : "done"); await new Promise(r => setTimeout(r, 500)); }
        }
        if (did.bye) break;
      }
    } catch (err) {
      if (on()) toast.error(err instanceof DOMException || !(err instanceof Error) ? micProblem(err) : err.message, { duration: 10_000, closeButton: true });
    }
    if (on()) end();
  }, [ready, end]);

  useEffect(() => {
    const hidden = () => { if (document.hidden && round.current && context.current?.state === "running") end(); };   // never listening unseen
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); quit(); context.current?.close().catch(() => {}); context.current = null; };
  }, [end, quit]);

  const orbIs = useCallback((e: HTMLButtonElement | null) => { orb.current = e; }, []);   // the loudness goes straight to it
  // The round button: sends at once what was said, or ends what is being read so that it listens
  const press = () => { if (phase === "listening") recording.current?.stop(); else if (phase === "speaking") silence.current?.(); };
  return { on: phase !== "off", shown: ready !== null, phase, heard, start, end, press, orbIs };
}
export type Conversing = ReturnType<typeof useConversation>;

export function ConversationButton({ talk, className }: { talk: Conversing; className?: string }) {
  if (!talk.shown) return null;
  return <Button type="button" size="icon" variant="ghost" onClick={talk.start} aria-label="Start a conversation" title="Conversation: talk, and hear the answers" className={className}><AudioLines className="h-4 w-4" /></Button>;
}

const SAYS: Record<Exclude<Phase, "off">, [string, string]> = {
  listening: ["Listening…", "Sent when you stop talking"], writing: ["One moment…", ""], thinking: ["Thinking…", ""], speaking: ["Speaking…", "Press the button to talk"],
};
// In place of the message box while it lasts
export function ConversationBar({ talk }: { talk: Conversing }) {
  const { phase, heard, orbIs, press, end } = talk;
  if (phase === "off") return null;
  const [title, hint] = SAYS[phase], listening = phase === "listening", works = phase === "writing" || phase === "thinking";
  return (
    <div className="flex w-full items-center gap-4 p-2">
      <button ref={orbIs} type="button" onClick={press} disabled={works} data-listening={listening || undefined} aria-label={listening ? "Send now" : works ? title : "Stop reading, and listen"}
        className={cn("voice-orb press flex h-12 w-12 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40", listening ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
        {listening ? <ArrowUp className="h-5 w-5" /> : works ? <Spinner className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
      </button>
      <div aria-live="polite" className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{title}</p>
        {(works && heard || hint) && <p className="line-clamp-2 text-muted-foreground wrap-anywhere">{works ? heard : hint}</p>}
      </div>
      <Button type="button" variant="outline" onClick={end} className="shrink-0"><Square className="mr-1.5 h-3.5 w-3.5" />End</Button>
    </div>
  );
}
