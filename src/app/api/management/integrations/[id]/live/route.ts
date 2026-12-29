import { NextRequest } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { getIntegration } from "@/lib/integrations/store";
import { cameraLive } from "@/lib/integrations/camera";

// A camera's live video (?device=)
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  await requireAccess(...DEVICES_SHOWN);
  return cameraLive(await getIntegration(Number((await ctx.params).id) || 0), req.nextUrl.searchParams.get("device") ?? "", req.signal, req.nextUrl.searchParams);
}
