"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PATIENCE } from "@/lib/integrations/types";
import type { Did, VoiceEvent } from "@/lib/voice/types";
import { OVER } from "./Conversation";
import { VoicesNow } from "./Dictate";
import { openEar, type Ear, type Turn } from "./ear";
import { liveFailed, liveMay, openLive, type Line, type Live, type Spoken } from "./live";
import { chime, micProblem, play, soundOver } from "./record";

const NOTHING = 7000;   // ms until nobody said anything

export interface VoiceNow {
  phase: "off" | "starting" | "listening" | "working" | "over" | "live";   // live: both talk freely, until it is closed
  live?: "listening" | "thinking" | "speaking"; lines?: Line[]; muted?: boolean;
  heard?: string; status?: string; answer?: string; note?: string; error?: string;
  did?: Did;
  confirm?: { id: string; what: string[] };
}

// What comes back of a question, as it happens
async function ask(body: { text: string; aloud?: string; read?: boolean }, signal: AbortSignal, take: (e: VoiceEvent) => unknown) {
  const res = await fetch("/api/voice", { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "Tiberius didn't answer");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read(), lines = (rest + (value ?? "")).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) if (line) await take(JSON.parse(line) as VoiceEvent);
    if (done) break;
  }
}
const why = (err: unknown) => err instanceof Error && !/fetch|network|load failed/i.test(err.message) ? err.message : "The connection was lost. Say it again";

// Pressing the button listens at once: a browser gives sound and the microphone only to a press
export function useVoice() {
  const voices = useContext(VoicesNow), talks = voices?.talks, writes = !!voices?.writes, patience = voices?.patience ?? PATIENCE, live = useRef<Live | null>(null);
  const [now, setNow] = useState<VoiceNow>({ phase: "off" });
  const context = useRef<AudioContext | null>(null), ear = useRef<Ear | null>(null), turn = useRef<Turn | null>(null), asking = useRef<AbortController | null>(null), silence = useRef<(() => void) | null>(null);
  const round = useRef(0);                              // each press is a new one: what comes from the one before is dropped
  const orb = useRef<HTMLButtonElement | null>(null);   // the loudness goes straight to it, without drawing the page again

  const quit = useCallback(() => {
    round.current++;
    ear.current?.close();
    asking.current?.abort();
    silence.current?.();
    live.current?.end();
    live.current = null;
    ear.current = turn.current = asking.current = silence.current = null;
  }, []);

  const start = useCallback(async () => {
    quit();
    const mine = round.current, current = () => mine === round.current;
    const set = (f: Partial<VoiceNow>) => { if (current()) setNow(n => ({ ...n, ...f })); };
    setNow({ phase: "starting" });
    const sound = context.current ??= new AudioContext();
    sound.resume().catch(() => {});
    const level = (n: number) => orb.current?.style.setProperty("--level", n.toFixed(2));
    if (talks === "live" && (!writes || liveMay())) {
      const mineOnly = asking.current = new AbortController();
      const answer = async (text: string, aloud: string): Promise<Spoken> => {
        const did: Did = { done: [], failed: [] }, spoken: Spoken = { say: "" };
        let waits = "";
        set({ did: undefined, confirm: undefined, error: undefined });
        try {
          await ask({ text, aloud }, mineOnly.signal, e => {
            if (e.type === "did") { did.done.push(...e.done); did.failed.push(...e.failed); set({ did: { ...did } }); }
            else if (e.type === "confirm") { waits = `${e.what.join(", ")}?`; set({ confirm: e }); }
            else if (e.type === "answer") spoken.say = e.text;
            else if (e.type === "bye") spoken.bye = true;
            else if (e.type === "error") { spoken.say = e.error; spoken.failed = true; }
          });
        } catch (err) { spoken.say = why(err); spoken.failed = true; }
        if (did.failed.length) spoken.failed = true;
        return { ...spoken, say: [did.done.length ? `Done: ${did.done.join(", ")}.` : "", did.failed.length ? `This didn't work: ${did.failed.join(", ")}.` : "", spoken.say, waits && `It needs a yes first: ${waits}`].filter(Boolean).join(" ") };
      };
      try {
        const talk = await openLive(sound, answer, [], {
          phase: p => set({ live: p }), lines: lines => set({ lines }), level,
          over: reason => { if (!current()) return; live.current = null; if (OVER[reason]) toast(OVER[reason]); quit(); setNow({ phase: "off" }); },
        }, mineOnly.signal, patience * 1000);
        if (!current()) { talk.end(); return; }
        live.current = talk;
        set({ phase: "live", live: "listening" });
        return;
      } catch (err) {
        if (!current()) return;
        if (!writes || err instanceof DOMException) { set({ phase: "over", error: err instanceof DOMException || !(err instanceof Error) ? micProblem(err) : err.message }); return; }
        liveFailed();                                       // one question then, with the other voice
        toast("Another voice goes on", { description: err instanceof Error ? err.message : undefined });
      }
    }
    let text: string | null;
    try {
      const e = await openEar(sound, level, true);
      if (!current()) { e.close(); return; }
      ear.current = e;
      set({ phase: "listening" });
      turn.current = e.listen({ nothing: NOTHING, on: heard => set({ heard }) });
      text = await turn.current.words;
      e.close();
    } catch (err) { ear.current?.close(); set({ phase: "over", error: err instanceof Error ? err.message : micProblem(err) }); return; }
    if (!current()) return;
    ear.current = turn.current = null;
    if (!text) { set({ phase: "over", heard: undefined, error: "I didn't hear anything" }); return; }

    set({ phase: "working", heard: text, status: "Thinking…" });
    const mineOnly = asking.current = new AbortController();
    let did: Did = { done: [], failed: [] };
    const take = async (e: VoiceEvent) => {
      if (e.type === "status") set({ status: e.text });
      else if (e.type === "confirm") { set({ confirm: e }); chime(sound, "ask"); }
      else if (e.type === "did") { did = { done: [...did.done, ...e.done], failed: [...did.failed, ...e.failed] }; set({ did }); chime(sound, e.failed.length ? "failed" : "done"); }
      else if (e.type === "answer") { set({ answer: e.text, status: undefined }); }
      else if (e.type === "sound") { const stop = await play(sound, e.file).catch(() => null); if (current()) silence.current = stop; else stop?.(); }
      else if (e.type === "note") set({ note: e.text });
      else if (e.type === "error") { set({ error: e.error }); chime(sound, "failed"); }
    };
    try {
      await ask({ text, read: true }, mineOnly.signal, e => current() ? take(e) : undefined);
    } catch (err) {
      if (current()) { set({ error: why(err) }); chime(sound, "failed"); }
    }
    if (!current()) return;
    asking.current = null;
    set({ phase: "over", status: undefined });
  }, [quit, talks, writes, patience]);

  // Yes or no to what lets someone in, or can't be taken back
  const settle = useCallback(async (yes: boolean) => {
    const id = now.confirm?.id, mine = round.current, talks = live.current, tell = (what: string) => talks?.tell(`The user answered on the screen. ${what}`);
    if (!id) return;
    const send = () => fetch("/api/voice/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, yes }) }).catch(() => null);
    if (!yes) { void send(); setNow(n => ({ ...n, confirm: undefined, note: talks ? undefined : "Nothing was done" })); tell("The answer was no: nothing was done."); return; }
    setNow(n => ({ ...n, ...(talks ? {} : { phase: "working", status: "Doing it…" }), confirm: undefined }));
    const res = await send();
    const did = await res?.json().catch(() => null) as Did & { error?: string } | null;
    tell(!res?.ok || !did ? "It isn't known whether it was done." : did.failed.length ? `It didn't work: ${did.failed.join(", ")}.` : `Done: ${did.done.join(", ")}.`);
    if (context.current && !talks) chime(context.current, res?.ok && !did?.failed.length ? "done" : "failed");
    if (mine === round.current) setNow(n => ({ ...n, ...(talks ? {} : { phase: "over" }), status: undefined, ...(res?.ok && did ? { did } : { error: did?.error ?? "It isn't known whether that was done. Look at its page" }) }));
  }, [now.confirm]);

  const close = useCallback(() => { quit(); setNow(n => ({ ...n, phase: "off" })); context.current?.suspend().catch(() => {}); soundOver(); }, [quit]);

  useEffect(() => {
    // Never listening unseen
    const hidden = () => { if (document.hidden && (ear.current || live.current)) close(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); quit(); context.current?.close().catch(() => {}); context.current = null; };
  }, [close, quit]);

  const mute = () => { live.current?.mute(!now.muted); setNow(n => ({ ...n, muted: !n.muted })); };
  return { now, start, mute, close, settle, orb, send: () => turn.current?.send() };
}
export type Voice = ReturnType<typeof useVoice>;
