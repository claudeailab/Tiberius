import { SignInEnded, describeError } from "@/lib/errors";
import type { ElevenLabs } from "@/lib/integrations/elevenlabs";
import { setIntegrationStatus } from "@/lib/integrations/store";
import type { VoiceEvent } from "./types";

// What comes of a question, as it happens: a JSON line each. Leaving the page stops it
export function voiceStream(req: Request, ears: ElevenLabs, run: (send: (e: VoiceEvent) => void, signal: AbortSignal) => Promise<void>): Response {
  const encoder = new TextEncoder(), stopped = new AbortController(), { signal } = stopped;
  req.signal.addEventListener("abort", () => stopped.abort());
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (line: string) => { try { controller.enqueue(encoder.encode(`${line}\n`)); } catch { stopped.abort(); } };
      const send = (e: VoiceEvent) => write(JSON.stringify(e));
      const ping = setInterval(() => write(""), 10_000);   // keeps proxies from closing it while the AI thinks
      try { await run(send, signal); } catch (err) {
        if (!signal.aborted) {
          console.error(`[voice] ${describeError(err)}`);
          if (err instanceof SignInEnded && err.message.startsWith("ElevenLabs")) await setIntegrationStatus(ears.id, "error", err.message).catch(() => {});
          send({ type: "error", error: describeError(err) });
        }
      }
      clearInterval(ping);
      try { controller.close(); } catch { /* the page is gone */ }
    },
    cancel: () => stopped.abort(),
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
