import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { loadDevices } from "@/lib/integrations";
import { playersOf, setPlayers } from "@/lib/integrations/spotify";
import { getIntegration } from "@/lib/integrations/store";
import { LATEST } from "@/lib/integrations/together";

type Ctx = { params: Promise<{ id: string }> };
const spotify = async (ctx: Ctx) => { const i = await getIntegration(Number((await ctx.params).id) || 0); return i?.config.provider === "spotify" ? i : null; };
const gone = () => NextResponse.json({ error: "Not found" }, { status: 404 });
const input = z.object({ removed: z.array(z.string().min(1).max(300)).max(200).optional(), later: z.record(z.string().max(100), z.number().int().min(-LATEST).max(LATEST)).optional() });

// Spotify's players: which were removed here, and the timing of speakers that play along with a HomePod
export async function GET(_req: NextRequest, ctx: Ctx) {
  await requireAccess(...DEVICES_SHOWN);
  const i = await spotify(ctx);
  return i ? NextResponse.json(playersOf(i)) : gone();
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("devices:edit", "integrations:edit");
  const i = await spotify(ctx);
  if (!i) return gone();
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  await setPlayers(i, parsed.data);
  if (parsed.data.removed) {
    await logAudit({ userEmail: user.email, action: "update", resource: "device", detail: `${i.name}: players removed: ${parsed.data.removed.join(", ") || "none"}`, ip: getClientIp(req) });
    await loadDevices(i);
  }
  return NextResponse.json(playersOf(i));
}
