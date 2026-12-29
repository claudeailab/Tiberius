import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";
import { everyVersion } from "@/lib/integrations/infrared/remote";
import { setInfrared } from "@/lib/integrations/shelly";
import { getIntegration } from "@/lib/integrations/store";

// Every protocol an air conditioner can be told in, by brand
export async function GET() {
  await requireAccess("devices:edit", "integrations:edit");
  return NextResponse.json({ versions: everyVersion() });
}

// try: sends "on, Cool 24°" in one version, and changes nothing else. use: tells it in this one from now on ("stored": the codes
// on its controller again). is: what it really is now, without sending anything
const body = z.object({ deviceId: z.string().min(1).max(100), deviceName: z.string().max(255) }).and(z.union([
  z.object({ do: z.enum(["try", "use"]), version: z.string().min(1).max(60) }), z.object({ do: z.literal("is"), on: z.boolean() }),
]));

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireAccess("devices:edit", "integrations:edit");
  const i = await getIntegration(Number((await ctx.params).id) || 0);
  if (i?.config.provider !== "shelly") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { deviceId, deviceName, ...what } = parsed.data;
  let done: string;
  try { done = await setInfrared(i, deviceId, what); } catch (err) { return NextResponse.json({ error: describeError(err) }, { status: 400 }); }
  await logAudit({ userEmail: user.email, action: what.do === "try" ? "control" : "update", resource: "device", detail: `${i.name} · ${deviceName}: ${done}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
