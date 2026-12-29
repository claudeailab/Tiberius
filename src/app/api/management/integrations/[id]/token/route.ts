import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { disconnect, isCompanion, loadCompanion } from "@/lib/companion/server";
import { hashOf, isComposeToken, newToken } from "@/lib/companion/token";
import { getIntegration, updateIntegration } from "@/lib/integrations/store";

// Bitfocus Companion: a new access token, told this once; the one before it stops working
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireAccess("integrations:edit");
  const i = await getIntegration(Number((await ctx.params).id) || 0);
  if (!i || !isCompanion(i)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (isComposeToken(i.config.hash)) return NextResponse.json({ error: "Its token is set in docker-compose.yml: change it there" }, { status: 400 });
  const token = newToken();
  await updateIntegration(i.id, { config: { ...i.config, hash: hashOf(token) } });
  disconnect(i.id);
  await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `companion: ${i.name}, new access token`, ip: getClientIp(req) });
  return NextResponse.json({ token, ...await loadCompanion((await getIntegration(i.id))!) });
}
