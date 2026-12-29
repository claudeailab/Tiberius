"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Mic, MicOff, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { NEEDS, Ready } from "./Dictate";
import { SILENCE, openLive, type Line, type Live, type Spoken } from "./live";
import { chime, micProblem, play, record, soundOver, writeDown, type Recording } from "./record";

export type { Spoken };
type Phase = "off" | "starting" | "listening" | "writing" | "thinking" | "speaking";
const QUIET = 1500, LONGEST = 120, ROUND = 45_000;   // ms, s, ms: silence is recorded in rounds, so that little of it is sent along

// Why a live conversation is over, when the person didn't end it
export const OVER = { silence: "The conversation ended: nothing was said for 5 minutes", bye: "", lost: "The conversation ended: the connection was lost", limit: "The conversation reached its longest time. Start a new one" };

// Talking with a chat, hands-free, until the person ends it or says nothing for five minutes. With OpenAI Voice both talk
// freely (live.ts). With ElevenLabs one after the other: it listens, sends what was said once it is quiet, reads the answer
// aloud and listens again. ask: sends it, and gives the answer when that is complete; aloud: what goes with it (voice/types.ts).
// before: what the chat has already
export function useConversation(ask: (text: string, aloud: true | string) => Promise<Spoken>, before: () => Line[]) {
  const ready = useContext(Ready);
  const [phase, setPhase] = useState<Phase>("off"), [heard, setHeard] = useState(""), [muted, setMuted] = useState(false);
  const context = useRef<AudioContext | null>(null), recording = useRef<Recording | null>(null), asking = useRef<AbortController | null>(null), silence = useRef<(() => void) | null>(null);
  const live = useRef<Live | null>(null);
  const round = useRef(0), orb = useRef<HTMLButtonElement>(null), latest = useRef({ ask, before });
  useEffect(() => { latest.current = { ask, before }; });

  const quit = useCallback(() => {
    round.current++;
    recording.current?.cancel();
    asking.current?.abort();
    silence.current?.();
    live.current?.end();
    live.current = null;
    recording.current = asking.current = silence.current = null;
  }, []);
  const end = useCallback(() => {
    quit();
    context.current?.suspend().catch(() => {});
    soundOver();
    setPhase("off");
  }, [quit]);

  const start = useCallback(async () => {
    if (ready === "no") { toast.error("Nothing can listen yet", { description: NEEDS }); return; }
    const mine = ++round.current, on = () => mine === round.current;
    const level = (n: number) => orb.current?.style.setProperty("--level", (n * 0.4).toFixed(2));
    setHeard("");
    setMuted(false);
    setPhase("starting");
    const sound = context.current ??= new AudioContext();
    sound.resume().catch(() => {});
    try {
      if (ready === "live") {
        const going = asking.current = new AbortController();
        const talk = await openLive(sound, (text, said) => latest.current.ask(text, said), latest.current.before(), {
          phase: p => { if (on()) setPhase(p); }, lines: l => { if (on()) setHeard(l.at(-1)?.text.trim() ?? ""); }, level,
          over: why => { if (!on()) return; live.current = null; if (OVER[why]) toast(OVER[why]); end(); },
        }, going.signal);
        if (on()) live.current = talk; else talk.end();
        return;
      }
      let since = Date.now();   // when something was last said
      while (on()) {
        setPhase("listening");
        const r = await record(sound, level, { longest: LONGEST, quiet: QUIET, nothing: ROUND });
        if (!on()) { r.cancel(); return; }
        recording.current = r;
        const said = await r.sound;
        if (!on()) return;
        recording.current = null;
        if (!said) { if (Date.now() - since < SILENCE) continue; toast(OVER.silence); break; }
        setPhase("writing");
        const going = asking.current = new AbortController();
        // A noise that was no speech is no reason to end it
        const words = await writeDown(said, going.signal).catch((err: Error) => { if (err.message === "Nothing was heard") return ""; throw err; });
        if (!on()) return;
        if (!words) continue;
        since = Date.now();
        setHeard(words);
        setPhase("thinking");
        const did = await latest.current.ask(words, true);
        if (!on()) return;
        setPhase("speaking");
        const res = did.say ? await fetch("/api/voice/say", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: did.say }), signal: going.signal }).catch(() => null) : null;
        if (!on()) return;
        if (res?.ok) {
          const file = await res.arrayBuffer();
          await new Promise<void>(over => {
            silence.current = over;   // stopped before it began
            play(sound, file, over).then(stop => { if (on() && silence.current === over) silence.current = stop; else stop(); }, () => over());
          });
          silence.current = null;
        } else {
          if (res) toast.error((await res.json().catch(() => null))?.error ?? "The answer couldn't be read aloud");
          if (on()) { chime(sound, did.failed ? "failed" : "done"); await new Promise(r => setTimeout(r, 500)); }
        }
        if (did.bye) break;
        since = Date.now();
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
  // The round button: in a live conversation the microphone on or off; else it sends at once what was said, or ends what is
  // being read so that it listens
  const press = () => { if (ready === "live") { live.current?.mute(!muted); setMuted(!muted); } else if (phase === "listening") recording.current?.stop(); else if (phase === "speaking") silence.current?.(); };
  return { on: phase !== "off", shown: ready !== null, live: ready === "live", muted, phase, heard, start, end, press, orbIs };
}
export type Conversing = ReturnType<typeof useConversation>;

export function ConversationButton({ talk, className }: { talk: Conversing; className?: string }) {
  if (!talk.shown) return null;
  return <Button type="button" size="icon" variant="ghost" onClick={talk.start} aria-label="Start a conversation" title="Conversation: talk, and hear the answers" className={className}><AudioLines className="h-4 w-4" /></Button>;
}

const SAYS: Record<Exclude<Phase, "off">, [string, string]> = {
  starting: ["One moment…", ""], listening: ["Listening…", "Sent when you stop talking"], writing: ["One moment…", ""], thinking: ["Thinking…", ""], speaking: ["Speaking…", "Press the button to talk"],
};
const LIVE = { ...SAYS, listening: ["Listening…", "Just talk"], thinking: ["Working on it…", "You can go on talking"], speaking: ["Speaking…", "Interrupt it whenever you like"] } as typeof SAYS;

// In place of the message box while it lasts
export function ConversationBar({ talk }: { talk: Conversing }) {
  const { live, muted, phase, heard, orbIs, press, end } = talk;
  if (phase === "off") return null;
  const [title, hint] = muted ? ["Microphone off", "Press the button to talk"] : (live ? LIVE : SAYS)[phase], listening = live ? phase !== "starting" && !muted : phase === "listening", works = phase === "starting" || !live && (phase === "writing" || phase === "thinking");
  const does = works ? title : live ? muted ? "Turn the microphone on" : "Turn the microphone off" : listening ? "Send now" : "Stop reading, and listen", said = live ? !muted && heard : works && heard;
  const Icon = live ? muted ? MicOff : Mic : listening ? ArrowUp : Mic;
  return (
    <div className="flex w-full items-center gap-4 p-2">
      <button ref={orbIs} type="button" onClick={press} disabled={works} data-listening={listening || undefined} aria-label={does} title={does} aria-pressed={live && !works ? !muted : undefined}
        className={cn("voice-orb press flex h-12 w-12 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40", listening ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
        {works ? <Spinner className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
      </button>
      <div aria-live="polite" className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{title}</p>
        {(said || hint) && <p className="line-clamp-2 text-muted-foreground wrap-anywhere">{said || hint}</p>}
      </div>
      <Button type="button" variant="outline" onClick={end} className="shrink-0"><Square className="mr-1.5 h-3.5 w-3.5" />End</Button>
    </div>
  );
}
