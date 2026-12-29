import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { asThem } from "@/lib/as-them";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";
import { findElevenLabs, hear, speak, thinker } from "@/lib/integrations/elevenlabs";
import { isRateLimited } from "@/lib/rate-limit";
import { answerVoice } from "@/lib/voice/assistant";
import { namesOf, readHome } from "@/lib/voice/home";
import { voiceStream } from "@/lib/voice/stream";
import { MAX_SOUND } from "@/lib/voice/types";

// The microphone button: a recording in, what comes of it out, as it happens
export async function POST(req: NextRequest) {
  const user = await requireAccess("devices");
  if (Number(req.headers.get("content-length")) > MAX_SOUND + 100_000) return NextResponse.json({ error: "That was too long. Say it in half a minute" }, { status: 413 });
  const form = await req.formData().catch(() => null), sound = form?.get("sound");
  if (!(sound instanceof Blob) || !sound.size || sound.size > MAX_SOUND) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`voice:${user.id}`, 30, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findElevenLabs(), who = ears && await thinker(ears);
  if (!ears || !who) return NextResponse.json({ error: ears ? "Connect Anthropic or OpenAI in Integrations first" : "ElevenLabs isn't connected any more" }, { status: 409 });

  const ip = getClientIp(req);
  return voiceStream(req, ears, async (send, signal) => {
    const home = await readHome();
    const text = await hear(ears, sound, namesOf(home), signal);
    if (!text) { send({ type: "error", error: "I didn't hear anything" }); return; }
    send({ type: "heard", text });
    const { words } = await answerVoice({ said: text, home, who, email: user.email, ip, user: user.id, access: user.access, page: { headers: asThem(req), admin: user.isAdmin }, asker: `user:${user.id}`, send, signal });
    if (!words) return;
    send({ type: "answer", text: words });
    // No sound is no reason to lose the answer
    if (ears.config.voice) await speak(ears, words, signal).then(mp3 => send({ type: "sound", mp3: mp3.toString("base64") }), err => {
      if (signal.aborted) return;
      console.error(`[voice] not spoken: ${describeError(err)}`);
      send({ type: "note", text: describeError(err) });
    });
  });
}
