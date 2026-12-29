import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { describeError } from "@/lib/errors";
import { NO_EARS, earsEnded, findEars, readAloud, speak } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import { HAS_CHAT } from "@/lib/voice/may-talk";

const body = z.object({ text: z.string().trim().min(1).max(60_000) });

// A piece of an answer in a chat's conversation mode, read aloud, where the ears can't hold a conversation by themselves (live/route.ts)
export async function POST(req: NextRequest) {
  const user = await requireAccess(...HAS_CHAT);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !readAloud(parsed.data.text)) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`say:${user.id}`, 60, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findEars();
  if (!ears) return NextResponse.json({ error: NO_EARS }, { status: 409 });
  try {
    const { type, file } = await speak(ears, parsed.data.text, req.signal);
    return new NextResponse(new Uint8Array(file), { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
  } catch (err) {
    await earsEnded(ears, err);
    const error = describeError(err);
    if (!req.signal.aborted) console.error(`[voice] not spoken: ${error}`);
    return NextResponse.json({ error }, { status: 424 });
  }
}
