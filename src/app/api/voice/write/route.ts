import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { describeError } from "@/lib/errors";
import { NO_EARS, earsEnded, findEars, writer } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import { HAS_CHAT } from "@/lib/voice/may-talk";
import { namesOf, readHome } from "@/lib/voice/home";

const body = z.object({ turns: z.boolean() });

// Where the page sends the microphone's sound to get the words while they are said, good for one time
export async function POST(req: NextRequest) {
  const user = await requireAccess(...HAS_CHAT);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`write:${user.id}`, 60, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findEars();
  if (!ears) return NextResponse.json({ error: NO_EARS }, { status: 409 });
  try { return NextResponse.json(await writer(ears, namesOf(await readHome()), parsed.data.turns), { headers: { "Cache-Control": "no-store" } }); }
  catch (err) {
    await earsEnded(ears, err);
    const error = describeError(err);
    console.error(`[voice] live words: ${error}`);
    return NextResponse.json({ error }, { status: 424 });
  }
}
