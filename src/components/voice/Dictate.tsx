"use client";

import { PATIENCE } from "@/lib/integrations/types";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { micProblem, record, soundOver, writeDown, type Recording } from "./record";

// no: nothing can write down what is said; ears: one after the other; live: it can also hold a conversation (live.ts). null: not a page of the app
export const Ready = createContext<"no" | "ears" | "live" | null>(null);
export const Patience = createContext<number>(PATIENCE);   // seconds a conversation listens while nobody speaks
export const DictationProvider = ({ ready, live, patience, children }: { ready: boolean; live: boolean; patience: number; children: React.ReactNode }) => (
  <Ready.Provider value={live ? "live" : ready ? "ears" : "no"}><Patience.Provider value={patience}>{children}</Patience.Provider></Ready.Provider>
);
export const NEEDS = "Connect OpenAI Voice or ElevenLabs in Integrations";

export const LISTENING = "Listening…";
const LONGEST = 120, QUIET = 4000, NOTHING = 10_000;   // people stop to think while they dictate

// What was said goes after what is in the box already
export const added = (text: string, words: string, most: number) => `${text}${text && !/\s$/.test(text) ? " " : ""}${words}`.slice(0, most);

// The microphone of a chat: a press listens, a second one (or a while of silence) ends it, and the words are put in the box
export function Dictate({ onWords, onListening, className }: { onWords: (text: string) => void; onListening: (on: boolean) => void; className?: string }) {
  const ready = useContext(Ready);
  const [phase, setPhase] = useState<"off" | "listening" | "writing">("off");
  const recording = useRef<Recording | null>(null), context = useRef<AudioContext | null>(null), button = useRef<HTMLButtonElement>(null), gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    const hidden = () => { if (document.hidden) recording.current?.cancel(); };   // never listening unseen
    document.addEventListener("visibilitychange", hidden);
    return () => { gone.current = true; document.removeEventListener("visibilitychange", hidden); recording.current?.cancel(); context.current?.close().catch(() => {}); context.current = null; };
  }, []);

  if (ready === null) return null;

  async function listen() {
    if (recording.current) { recording.current.stop(); return; }
    if (phase !== "off") return;
    if (ready === "no") { toast.error("Nothing can listen yet", { description: NEEDS }); return; }
    const box = button.current?.closest("form")?.querySelector("textarea");
    setPhase("listening");
    try {
      const sound = context.current ??= new AudioContext();
      sound.resume().catch(() => {});
      const r = recording.current = await record(sound, level => button.current?.style.setProperty("--level", level.toFixed(2)), { longest: LONGEST, quiet: QUIET, nothing: NOTHING });
      if (gone.current) r.cancel(); else onListening(true);
      const said = await r.sound;
      recording.current = null;
      if (!gone.current) onListening(false);
      sound.suspend().catch(() => {});
      soundOver();
      if (gone.current) return;
      if (!said) { toast("Nothing was heard"); return; }
      setPhase("writing");
      const words = await writeDown(said);
      if (gone.current) return;
      onWords(words);
      box?.focus();
    } catch (err) {
      toast.error(err instanceof DOMException || !(err instanceof Error) ? micProblem(err) : err.message, { duration: 10_000, closeButton: true });
    } finally { recording.current = null; if (!gone.current) setPhase("off"); }
  }

  const on = phase === "listening", says = on ? "Stop, and write it down" : phase === "writing" ? "Writing it down…" : "Talk instead of typing";
  return (
    <Button ref={button} type="button" size="icon" variant={on ? "default" : "ghost"} loading={phase === "writing"} onClick={listen} aria-label={says} title={says} aria-pressed={on}
      className={cn(className, on && "shadow-[0_0_0_calc(0.125rem+var(--level,0)*0.5rem)_color-mix(in_oklab,var(--color-primary)_35%,transparent)]")}>
      {on ? <Square className="h-3.5 w-3.5" /> : phase === "off" && <Mic className="h-4 w-4" />}
    </Button>
  );
}
