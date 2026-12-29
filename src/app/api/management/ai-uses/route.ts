import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { aiUses, chooseAi } from "@/lib/integrations/ai";
import { AI_PLACES, aiName, type AiPlace } from "@/lib/integrations/types";

const PLACES = Object.keys(AI_PLACES) as [AiPlace, ...AiPlace[]];
const choice = z.object({ place: z.enum(["default", ...PLACES]), id: z.number().int().nonnegative() });   // id 0: the default one

// Which account of Claude or ChatGPT is used where, for everyone
export async function PUT(req: NextRequest) {
  const user = await requireAccess("integrations:edit");
  const parsed = choice.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { place, id } = parsed.data, ai = await chooseAi(place, id);
  if (!ai) return NextResponse.json({ error: "This AI isn't connected" }, { status: 409 });
  const uses = await aiUses();
  await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `AI for ${place === "default" ? "everything without its own" : AI_PLACES[place]}: ${id ? aiName(ai, uses.ais) : "the default account"}`, ip: getClientIp(req) });
  return NextResponse.json({ uses });
}
