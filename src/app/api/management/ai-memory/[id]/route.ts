import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { changeMemory, forgetMemory, getMemory, memoryNeeds, memoryText } from "@/lib/ai-chat/memory";
import { MEMORY_PLACES } from "@/lib/ai-chat/types";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const find = async (ctx: Ctx) => getMemory(Number((await ctx.params).id) || 0);
const gone = () => NextResponse.json({ error: "This was removed from Memory" }, { status: 404 });

const body = z.object({ place: z.enum(MEMORY_PLACES), text: memoryText, everywhere: z.boolean() });

export async function PUT(req: NextRequest, ctx: Ctx) {
  await requireAccess(...memoryNeeds("all"));
  const m = await find(ctx);
  if (!m) return gone();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write what the AI should remember" }, { status: 400 });
  const { place, text, everywhere } = parsed.data;
  await requireAccess(...memoryNeeds(m.place));
  const user = await requireAccess(...memoryNeeds(place));
  await changeMemory(m.id, { place: everywhere ? "all" : place, text });
  await logAudit({ userEmail: user.email, action: "update", resource: "ai memory", detail: text, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  await requireAccess(...memoryNeeds("all"));
  const m = await find(ctx);
  if (!m) return gone();
  const user = await requireAccess(...memoryNeeds(m.place));
  await forgetMemory(m.id);
  await logAudit({ userEmail: user.email, action: "delete", resource: "ai memory", detail: m.text, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
