import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { asThem } from "@/lib/as-them";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";
import { NO_AI, NO_EARS, findEars, hear, speak, thinker } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import { answerVoice } from "@/lib/voice/assistant";
import { namesOf, readHome } from "@/lib/voice/home";
import { voiceStream } from "@/lib/voice/stream";
import { MAX_SOUND, MAX_TYPED, spoken } from "@/lib/voice/types";

const words = z.object({ text: z.string().trim().min(1).max(MAX_TYPED), aloud: spoken });

// The microphone button: a recording in (or in a live conversation the words, which are then said by the voice there), what
// comes of it out, as it happens
export async function POST(req: NextRequest) {
  const user = await requireAccess("devices");
  if (Number(req.headers.get("content-length")) > MAX_SOUND + 100_000) return NextResponse.json({ error: "That was too long. Say it in half a minute" }, { status: 413 });
  const live = req.headers.get("content-type")?.startsWith("application/json") ? words.safeParse(await req.json().catch(() => null)) : null;
  const sound = live ? null : (await req.formData().catch(() => null))?.get("sound");
  if (live ? !live.success : !(sound instanceof Blob) || !sound.size || sound.size > MAX_SOUND) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`voice:${user.id}`, 30, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findEars(), who = ears && await thinker(ears);
  if (!ears || !who) return NextResponse.json({ error: ears ? NO_AI : NO_EARS }, { status: 409 });

  const ip = getClientIp(req);
  return voiceStream(req, ears, async (send, signal) => {
    const home = await readHome();
    const text = live?.data?.text ?? await hear(ears, sound as Blob, namesOf(home), signal);
    if (!text) { send({ type: "error", error: "I didn't hear anything" }); return; }
    send({ type: "heard", text });
    const { words } = await answerVoice({ said: text, home, who, email: user.email, ip, user: user.id, access: user.access, system: { headers: asThem(req), admin: user.isAdmin }, asker: `user:${user.id}`, ...(live ? { aloudBefore: typeof live.data?.aloud === "string" ? live.data.aloud : undefined, goodbye: () => send({ type: "bye" }) } : {}), send, signal });
    if (!words) return;
    send({ type: "answer", text: words });
    // No sound is no reason to lose the answer
    if (!live && ears.config.voice !== "") await speak(ears, words, signal).then(({ file }) => send({ type: "sound", file: file.toString("base64") }), err => {
      if (signal.aborted) return;
      console.error(`[voice] not spoken: ${describeError(err)}`);
      send({ type: "note", text: describeError(err) });
    });
  });
}
