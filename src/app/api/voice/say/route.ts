import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { describeError } from "@/lib/errors";
import { findElevenLabs, readAloud, speak } from "@/lib/integrations/elevenlabs";
import { isRateLimited } from "@/lib/rate-limit";
import { HAS_CHAT } from "@/lib/voice/may-talk";

const body = z.object({ text: z.string().trim().min(1).max(60_000) });

// An answer in a chat's conversation mode, read aloud: an MP3
export async function POST(req: NextRequest) {
  const user = await requireAccess(...HAS_CHAT);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !readAloud(parsed.data.text)) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`say:${user.id}`, 30, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findElevenLabs();
  if (!ears) return NextResponse.json({ error: "A conversation needs ElevenLabs: connect it in Integrations" }, { status: 409 });
  try {
    const mp3 = await speak(ears, parsed.data.text, req.signal);
    return new NextResponse(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (err) {
    const error = describeError(err);
    if (!req.signal.aborted) console.error(`[voice] not spoken: ${error}`);
    return NextResponse.json({ error }, { status: 424 });
  }
}
