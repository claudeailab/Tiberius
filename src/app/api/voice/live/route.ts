import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { describeError } from "@/lib/errors";
import { openPlanVoice, planVoice } from "@/lib/integrations/ai";
import { hangUp } from "@/lib/integrations/codex";
import { isOpenAiVoice, openLive } from "@/lib/integrations/openai-voice";
import { earsEnded, findEars } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import { shared } from "@/lib/shared";
import { namesOf, readHome } from "@/lib/voice/home";
import { liveRules } from "@/lib/voice/live";
import { HAS_CHAT } from "@/lib/voice/may-talk";

const body = z.object({ sdp: z.string().min(10).max(60_000), before: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(1500) })).max(10) });

// The plan's voice failed: for a while OpenAI Voice, where there is one, is asked at once instead of after another wait
const rest = shared("planVoiceRests", () => ({ until: 0 })), REST = 10 * 60_000;

// Opens a live conversation: the page's offer in, OpenAI's answer out. From then on they talk directly, and the page asks its
// chat for whatever the voice passes on (components/voice/live.ts). ChatGPT's voice, which is in the plan, else OpenAI Voice.
// by: which of the two it is, as they speak differently to the page
export async function POST(req: NextRequest) {
  const user = await requireAccess(...HAS_CHAT);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`live:${user.id}`, 10, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const [ears, plan] = await Promise.all([findEars(), planVoice()]), key = ears && isOpenAiVoice(ears) ? ears : null;
  if (!key && !plan) return NextResponse.json({ error: "OpenAI isn't connected any more. Reload the page" }, { status: 409 });
  const language = ears?.config.language, names = [...new Set(namesOf(await readHome()))].slice(0, 300), { sdp, before } = parsed.data;
  const instructions = liveRules(names, language ? new Intl.DisplayNames("en", { type: "language" }).of(language) ?? "" : "");
  let error = "";
  if (plan && !(key && Date.now() < rest.until)) try {
    const talk = await openPlanVoice(plan, { sdp, instructions, before });
    if (req.signal.aborted) hangUp(talk.id);   // ended before it began
    return NextResponse.json({ by: "plan", ...talk });
  } catch (err) { rest.until = Date.now() + REST; error = describeError(err); console.error(`[voice] conversation: ${error}`); }
  if (key) try { return NextResponse.json({ by: "key", sdp: await openLive(key, sdp, instructions, before) }); } catch (err) { await earsEnded(key, err); error = describeError(err); console.error(`[voice] conversation: ${error}`); }
  return NextResponse.json({ error }, { status: 424 });
}

// The conversation is over (id: as it was answered): what stays open for it here can go
export async function DELETE(req: NextRequest) {
  await requireAccess(...HAS_CHAT);
  hangUp(req.nextUrl.searchParams.get("id") ?? "");
  return NextResponse.json({ ok: true });
}
