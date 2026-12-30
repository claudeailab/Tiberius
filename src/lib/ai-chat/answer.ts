import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { describeError } from "@/lib/errors";
import { getClientIp } from "@/lib/client-ip";
import { spoken } from "@/lib/voice/types";
import { asThem } from "@/lib/as-them";
import { shared } from "@/lib/shared";
import type { Who } from "@/lib/voice/hands";
import type { Question } from "./converse";
import { addToTalk, getTalk, type TalkAbout } from "./talks";
import { MAX_MESSAGE, joined, type ChatEvent, type Said } from "./types";

// What every question carries, beside what it is about as it is on the page now
export const question = z.object({
  ai: z.number().int().positive(),   // the integration that answers
  text: z.string().trim().min(1).max(MAX_MESSAGE),
  aloud: spoken.optional(),     // it was said, in a conversation: the answer is read aloud
});

// The Chat goes on when its page is closed or the phone sleeps: some of what it is asked takes a while, and several can answer at once. By the chat: what
// they asked and what is being done, for the page when it is opened again
interface Going { text: string; status: string; stop: () => void }
const going = shared("chat answers", () => new Map<number, Going>());
export const goingOn = (chat: number) => { const g = going.get(chat); return g ? { text: g.text, status: g.status } : null; };
export const stopGoing = (chat: number) => going.get(chat)?.stop();
const LONGEST = 60 * 60_000;

// One question in, the answer as it is made (a JSON line per event), then both are kept in the talk. An empty line every
// 10 s keeps proxies from closing it while the AI thinks; leaving the page stops the AI (but in the Chat).
export function answer<T extends object>(req: NextRequest, user: Omit<Who, "ip" | "headers">, kind: TalkAbout, id: number, { ai, text, aloud }: z.infer<typeof question>, ask: (q: Question<T>) => Promise<void>) {
  const encoder = new TextEncoder();
  const stopped = new AbortController();
  const stays = kind === "chat", left = () => { if (!stays) stopped.abort(); };
  if (stays && going.has(id)) return NextResponse.json({ error: "It is still answering what you asked before" }, { status: 409 });
  if (stays) going.set(id, { text, status: "Thinking…", stop: () => stopped.abort() });
  const late = stays ? setTimeout(() => stopped.abort(), LONGEST) : undefined;
  req.signal.addEventListener("abort", left);
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reply: Said = { role: "assistant", text: "" };
      const write = (line: string) => { try { controller.enqueue(encoder.encode(`${line}\n`)); } catch { left(); } };
      const send = (e: ChatEvent<T>) => {
        const now = going.get(id);
        if (stays && now && e.type === "status") now.status = e.text;
        if (e.type === "text") reply.text = joined(reply.text, e.text);
        if (e.type === "error") reply.error = e.error;
        if (e.type === "noted") (reply.noted ??= []).push(e.note);
        write(JSON.stringify(e));
      };
      const ping = setInterval(() => write(""), 10_000);
      try {
        const { id: by, email, access, isAdmin } = user;
        await ask({ ai, aloud, user: by, who: { id: by, email, access, isAdmin, ip: getClientIp(req), headers: asThem(req) }, about: { kind, id }, before: await getTalk(kind, id), text, send, signal: stopped.signal });
      } catch (err) {
        if (!stopped.signal.aborted) {
          const message = describeError(err);
          console.error(`[ai] ${kind} chat: ${message}`);
          send({ type: "error", error: message });
        }
      }
      if (stopped.signal.aborted) reply.error = "Stopped";
      await addToTalk(kind, id, [{ role: "user", text }, reply]).catch(err => console.error(`[ai] ${kind} chat not kept: ${describeError(err)}`));
      clearInterval(ping);
      clearTimeout(late);
      if (stays) going.delete(id);
      try { controller.close(); } catch { /* the page is gone */ }
    },
    cancel: left,
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
