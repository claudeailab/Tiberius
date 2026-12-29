import { NextRequest } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { getClientIp } from "@/lib/client-ip";
import { getIntegration } from "@/lib/integrations/store";
import { touchScreen } from "@/lib/integrations/screen";

// A touch on a wall display's screen (?device=)
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireAccess(...DEVICES_SHOWN);
  const i = await getIntegration(Number((await ctx.params).id) || 0);
  return touchScreen(i, req.nextUrl.searchParams.get("device") ?? "", await req.json().catch(() => null), user.email, getClientIp(req));
}
