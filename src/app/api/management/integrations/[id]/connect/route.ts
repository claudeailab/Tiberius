import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { connectInfo, startConnecting } from "@/lib/integrations/spotify-connect";
import { getIntegration } from "@/lib/integrations/store";

type Ctx = { params: Promise<{ id: string }> };
const spotify = async (ctx: Ctx) => { const i = await getIntegration(Number((await ctx.params).id) || 0); return i?.config.provider === "spotify" ? i : null; };
const gone = () => NextResponse.json({ error: "Not found" }, { status: 404 });

// Spotify's HomePods: how far each one is, and (POST) help with connecting them. on: where Spotify opens
export async function GET(_req: NextRequest, ctx: Ctx) {
  await requireAccess(...DEVICES_SHOWN);
  const i = await spotify(ctx);
  return i ? NextResponse.json(connectInfo(i)) : gone();
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess(...DEVICES_SHOWN);
  const i = await spotify(ctx);
  if (!i) return gone();
  const parsed = z.object({ on: z.enum(["phone", "computer"]) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  startConnecting(i, parsed.data.on);
  await logAudit({ userEmail: user.email, action: "connect", resource: "device", detail: `${i.name}: HomePods`, ip: getClientIp(req) });
  return NextResponse.json(connectInfo(i));
}
