import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { asThem } from "@/lib/as-them";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";
import { NO_AI, findEars, speak, thinker } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import { answerVoice } from "@/lib/voice/assistant";
import { readHome } from "@/lib/voice/home";
import { voiceStream } from "@/lib/voice/stream";
import { MAX_TYPED, spoken } from "@/lib/voice/types";

// read: the answer is wanted as sound too; else a live conversation's voice says it
const body = z.object({ text: z.string().trim().min(1).max(MAX_TYPED), aloud: spoken.optional(), read: z.boolean().optional() });

// The microphone button: what was said in, what comes of it out, as it happens
export async function POST(req: NextRequest) {
  const user = await requireAccess("devices");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`voice:${user.id}`, 30, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const { text, aloud, read } = parsed.data, ears = await findEars(), who = await thinker(ears);
  if (!who) return NextResponse.json({ error: NO_AI }, { status: 409 });

  const ip = getClientIp(req);
  return voiceStream(req, ears, async (send, signal) => {
    const home = await readHome();
    const { words } = await answerVoice({ said: text, home, who, email: user.email, ip, user: user.id, access: user.access, system: { headers: asThem(req), admin: user.isAdmin }, asker: `user:${user.id}`, ...(read ? {} : { aloudBefore: typeof aloud === "string" ? aloud : undefined, goodbye: () => send({ type: "bye" }) }), send, signal });
    if (!words) return;
    send({ type: "answer", text: words });
    // No sound is no reason to lose the answer
    if (read && ears && ears.config.voice !== "") await speak(ears, words, signal).then(({ file }) => send({ type: "sound", file: file.toString("base64") }), err => {
      if (signal.aborted) return;
      console.error(`[voice] not spoken: ${describeError(err)}`);
      send({ type: "note", text: describeError(err) });
    });
  });
}
