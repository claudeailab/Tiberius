import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { describeError } from "@/lib/errors";
import { isOpenAiVoice, openLive } from "@/lib/integrations/openai-voice";
import { earsEnded, findEars } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import { namesOf, readHome } from "@/lib/voice/home";
import { liveRules } from "@/lib/voice/live";
import { HAS_CHAT } from "@/lib/voice/may-talk";

const body = z.object({ sdp: z.string().min(10).max(60_000), before: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(1500) })).max(10) });

// Opens a live conversation: the page's offer in, OpenAI's answer out. From then on they talk directly, and the page asks its
// chat for whatever the voice passes on (components/voice/live.ts)
export async function POST(req: NextRequest) {
  const user = await requireAccess(...HAS_CHAT);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`live:${user.id}`, 10, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findEars();
  if (!ears || !isOpenAiVoice(ears)) return NextResponse.json({ error: "OpenAI Voice isn't connected any more. Reload the page" }, { status: 409 });
  try {
    const { language } = ears.config, names = [...new Set(namesOf(await readHome()))].slice(0, 300);
    return NextResponse.json({ sdp: await openLive(ears, parsed.data.sdp, liveRules(names, language && (new Intl.DisplayNames("en", { type: "language" }).of(language) ?? "")), parsed.data.before) });
  } catch (err) {
    await earsEnded(ears, err);
    const error = describeError(err);
    console.error(`[voice] conversation: ${error}`);
    return NextResponse.json({ error }, { status: 424 });
  }
}
