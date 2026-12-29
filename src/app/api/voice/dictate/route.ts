import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { describeError } from "@/lib/errors";
import { NO_EARS, earsEnded, findEars, hear } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import { HAS_CHAT } from "@/lib/voice/may-talk";
import { namesOf, readHome } from "@/lib/voice/home";
import { MAX_SOUND } from "@/lib/voice/types";

// The microphone in a chat's message box: a recording in, its words out. Nothing is done with them: the person sends them
export async function POST(req: NextRequest) {
  const user = await requireAccess(...HAS_CHAT);
  if (Number(req.headers.get("content-length")) > MAX_SOUND + 100_000) return NextResponse.json({ error: "That was too long. Say it in two parts" }, { status: 413 });
  const sound = (await req.formData().catch(() => null))?.get("sound");
  if (!(sound instanceof Blob) || !sound.size || sound.size > MAX_SOUND) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`voice:${user.id}`, 30, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findEars();
  if (!ears) return NextResponse.json({ error: NO_EARS }, { status: 409 });
  try {
    const text = await hear(ears, sound, namesOf(await readHome()), req.signal);
    return text ? NextResponse.json({ text }) : NextResponse.json({ error: "Nothing was heard" }, { status: 422 });
  } catch (err) {
    await earsEnded(ears, err);
    const error = describeError(err);
    if (!req.signal.aborted) console.error(`[voice] dictation: ${error}`);
    return NextResponse.json({ error }, { status: 424 });
  }
}
