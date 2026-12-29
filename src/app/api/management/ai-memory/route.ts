import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { memoryNeeds, memoryText, remember } from "@/lib/ai-chat/memory";
import { MEMORY_PLACES } from "@/lib/ai-chat/types";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { describeError } from "@/lib/errors";
import { getClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const body = z.object({ place: z.enum(MEMORY_PLACES), text: memoryText, everywhere: z.boolean() });

// Something the AI should remember, written by hand
export async function POST(req: NextRequest) {
  await requireAccess(...memoryNeeds("all"));
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write what the AI should remember" }, { status: 400 });
  const { place, text, everywhere } = parsed.data, user = await requireAccess(...memoryNeeds(place));
  try {
    const { id, known } = await remember(everywhere ? "all" : place, text);
    if (!known) await logAudit({ userEmail: user.email, action: "create", resource: "ai memory", detail: text, ip: getClientIp(req) });
    return NextResponse.json({ id });
  } catch (err) { return NextResponse.json({ error: describeError(err) }, { status: 400 }); }
}
