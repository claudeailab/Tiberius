import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { chooseAi, connectedAis } from "@/lib/integrations/ai";
import { AI_PLACES, aiName, type AiPlace } from "@/lib/integrations/types";

const choice = z.object({ place: z.enum(Object.keys(AI_PLACES) as [AiPlace, ...AiPlace[]]), id: z.number().int().positive() });

// Which account of Claude or ChatGPT answers in a chat, for everyone
export async function PUT(req: NextRequest) {
  const user = await requireAccess("integrations:edit");
  const parsed = choice.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { place, id } = parsed.data, ai = await chooseAi(place, id);
  if (!ai) return NextResponse.json({ error: "This AI isn't connected" }, { status: 409 });
  await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `AI for ${AI_PLACES[place]}: ${aiName(ai, await connectedAis())}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
