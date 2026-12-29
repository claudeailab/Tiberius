"use client";

import { ArrowUp, Check, Mic, MicOff, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { Voice } from "./use-voice";

const EXAMPLES = "“Turn off the lights in the kitchen” · “When it gets dark, turn on the garden lights” · “Who won last night?”";

const LIVE = { listening: "Listening…", thinking: "Working on it…", speaking: "Speaking…" };

// What the microphone button opens: it listens at once. The round button sends what was said (quiet does too), then asks again.
// In a live conversation both just talk, and the button is the microphone, on or off
export function VoiceSheet({ voice }: { voice: Voice }) {
  const { now, start, close, settle, orb, send, mute } = voice, { phase } = now;
  const live = phase === "live", on = live && !now.muted, listening = phase === "listening" || phase === "starting", working = phase === "working";
  return (
    <Dialog open={phase !== "off"} onOpenChange={o => { if (!o) close(); }}>
      <DialogContent className="max-w-md" onOpenAutoFocus={e => { e.preventDefault(); orb.current?.focus(); }}>
        <DialogHeader>
          <DialogTitle>{phase === "starting" ? "One moment…" : live ? now.confirm ? "Shall I do this?" : now.muted ? "Microphone off" : LIVE[now.live ?? "listening"] : listening ? "Listening…" : now.confirm ? "Shall I do this?" : working ? "On it" : now.error ? "That didn't work" : "Talk to Tiberius"}</DialogTitle>
          <DialogDescription className="sr-only">{live ? "Just talk. Close this window to end the conversation." : "Say what you want. It is sent when you stop talking."}</DialogDescription>
        </DialogHeader>
        <div aria-live="polite" className="flex min-h-24 flex-col justify-center gap-3">
          {(listening && !now.heard || live && !now.lines?.length) && <p className="text-sm text-muted-foreground">{EXAMPLES}</p>}
          {now.heard && <p className={cn("wrap-anywhere", listening ? "text-lg leading-snug" : "text-muted-foreground")}>{listening ? now.heard : `“${now.heard}”`}</p>}
          {live && now.lines?.slice(-2).map((l, n) => l.role === "user" ? <p key={n} className="text-muted-foreground wrap-anywhere">“{l.text.trim()}”</p> : <p key={n} className="text-lg leading-snug wrap-anywhere">{l.text.trim()}</p>)}
          {now.did?.done.map((d, n) => <p key={n} className="flex items-start gap-2 wrap-anywhere"><Check aria-hidden className="mt-1 h-4 w-4 shrink-0 text-success" />{d}</p>)}
          {now.did?.failed.map((d, n) => <p key={n} className="flex items-start gap-2 text-destructive wrap-anywhere"><TriangleAlert aria-hidden className="mt-1 h-4 w-4 shrink-0" />{d}</p>)}
          {now.answer && <p className="text-lg leading-snug wrap-anywhere">{now.answer}</p>}
          {now.confirm && (
            <>
              {now.confirm.what.map((w, n) => <p key={n} className="text-lg leading-snug wrap-anywhere">{w}</p>)}
              <div className="flex gap-2"><Button variant="outline" className="flex-1" onClick={() => settle(false)}>No</Button><Button className="flex-1" disabled={working} onClick={() => settle(true)}>Yes, do it</Button></div>
            </>
          )}
          {now.error && <p className="text-destructive wrap-anywhere">{now.error}</p>}
          {now.note && <p className="text-sm text-muted-foreground wrap-anywhere">{now.note}</p>}
          {working && now.status && <p className="flex items-center gap-2 text-muted-foreground"><Spinner className="h-4 w-4" />{now.status}</p>}
        </div>
        <button ref={orb} type="button" onClick={() => { if (live) mute(); else if (phase === "listening") send(); else start(); }} disabled={phase === "starting"}
          aria-label={live ? on ? "Turn the microphone off" : "Turn the microphone on" : listening ? "Send" : working ? "Stop, and say something else" : "Speak again"} data-listening={listening || on || undefined}
          className={cn("voice-orb press mx-auto flex h-20 w-20 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40", listening || on ? "bg-primary text-primary-foreground" : "bg-muted text-foreground hover:bg-accent")}>
          {phase === "listening" ? <ArrowUp className="h-8 w-8" /> : live && now.muted ? <MicOff className="h-8 w-8" /> : <Mic className="h-8 w-8" />}
        </button>
      </DialogContent>
    </Dialog>
  );
}
