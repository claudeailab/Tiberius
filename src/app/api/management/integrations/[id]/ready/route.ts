import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { canHold } from "@/lib/integrations/camera-hold";
import { setReady } from "@/lib/integrations/camera-ready";
import { devices } from "@/lib/integrations/hub";
import { getIntegration } from "@/lib/integrations/store";

// Whether a camera's video is kept open, so it shows at once (?device=)
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireAccess("devices:edit", "integrations:edit");
  const parsed = z.object({ ready: z.boolean() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const i = await getIntegration(Number((await ctx.params).id) || 0), id = req.nextUrl.searchParams.get("device") ?? "";
  const camera = i && devices(i.id)?.devices.find(d => d.id === id);
  if (!camera || !canHold(i.config.provider, camera)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await setReady([`${i.id}:${id}`], parsed.data.ready);
  await logAudit({ userEmail: user.email, action: "update", resource: "device", detail: `${camera.name}: ${parsed.data.ready ? "shows at once" : "opens when someone looks"}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
