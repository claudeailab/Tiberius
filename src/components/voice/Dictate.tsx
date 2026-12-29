"use client";

import type { Voices } from "@/lib/integrations/speech";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { openEar, type Ear, type Turn } from "./ear";
import { soundOver } from "./record";

export const VoicesNow = createContext<Voices | null>(null);   // null: not a page of the app
export const VoiceProvider = ({ voices, children }: { voices: Voices; children: React.ReactNode }) => <VoicesNow.Provider value={voices}>{children}</VoicesNow.Provider>;
export const NEEDS = "Connect ElevenLabs or OpenAI Voice in Integrations";

export const LISTENING = "Listening…";
const QUIET = 4000, NOTHING = 10_000;   // people stop to think while they dictate

// What was said goes after what is in the box already
const added = (text: string, words: string, most: number) => `${text}${text && !/\s$/.test(text) ? " " : ""}${words}`.slice(0, most);

// The microphone of a chat: a press listens, a second one (or a while of silence) ends it. The words are in the box while they
// are said. Whoever types or sends meanwhile ends it too, and what they did stays. text: what is in the box; most: characters
export function Dictate({ text, onText, most, onListening, className }: { text: string; onText: (text: string) => void; most: number; onListening: (on: boolean) => void; className?: string }) {
  const voices = useContext(VoicesNow);
  const [phase, setPhase] = useState<"off" | "listening">("off");
  const ear = useRef<Ear | null>(null), turn = useRef<Turn | null>(null), context = useRef<AudioContext | null>(null), button = useRef<HTMLButtonElement>(null), gone = useRef(false);
  const wrote = useRef<string[] | null>(null);   // what the box got from here, the last few times (it is drawn a moment later); null: nobody dictates

  useEffect(() => {
    gone.current = false;
    const hidden = () => { if (document.hidden) turn.current?.drop(); };   // never listening unseen
    document.addEventListener("visibilitychange", hidden);
    return () => { gone.current = true; document.removeEventListener("visibilitychange", hidden); ear.current?.close(); context.current?.close().catch(() => {}); context.current = null; };
  }, []);
  useEffect(() => {
    if (wrote.current === null) return;
    if (!wrote.current.includes(text)) { wrote.current = null; turn.current?.drop(); return; }
    const box = button.current?.closest("form")?.querySelector("textarea");
    if (box) box.scrollTop = box.scrollHeight;   // the last words are seen
  }, [text]);

  if (voices === null) return null;

  async function listen() {
    if (turn.current) { turn.current.send(); return; }
    if (phase !== "off") return;
    if (!voices!.writes) { toast.error("Nothing can listen yet", { description: NEEDS }); return; }
    const box = button.current?.closest("form")?.querySelector("textarea"), before = text;
    const write = (words: string) => { if (gone.current || wrote.current === null) return; const t = added(before, words, most); wrote.current = [...wrote.current.slice(-20), t]; onText(t); };
    setPhase("listening");
    wrote.current = [before];
    try {
      const sound = context.current ??= new AudioContext();
      sound.resume().catch(() => {});
      const e = ear.current = await openEar(sound, level => button.current?.style.setProperty("--level", level.toFixed(2)), false);
      if (gone.current) { e.close(); return; }
      onListening(true);
      const t = turn.current = e.listen({ nothing: NOTHING, quiet: QUIET, on: write });
      const words = await t.words;
      if (gone.current || wrote.current === null) return;
      if (words) write(words); else toast("Nothing was heard");
      box?.focus();
    } catch (err) {
      if (!gone.current) toast.error(err instanceof Error ? err.message : "The microphone didn't start", { duration: 10_000, closeButton: true });
    } finally {
      ear.current?.close();
      ear.current = turn.current = wrote.current = null;
      context.current?.suspend().catch(() => {});
      soundOver();
      if (!gone.current) { onListening(false); setPhase("off"); }
    }
  }

  const on = phase === "listening", says = on ? "Stop" : "Talk instead of typing";
  return (
    <Button ref={button} type="button" size="icon" variant={on ? "default" : "ghost"} onClick={listen} aria-label={says} title={says} aria-pressed={on}
      className={cn(className, on && "shadow-[0_0_0_calc(0.125rem+var(--level,0)*0.5rem)_color-mix(in_oklab,var(--color-primary)_35%,transparent)]")}>
      {on ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
    </Button>
  );
}
