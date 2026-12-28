import { NextRequest } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { getIntegration } from "@/lib/integrations/store";
import { cameraSnapshot, cameraStill } from "@/lib/integrations/camera";

// A camera's current picture (?device=; last=1: the last one there is)
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  await requireUser();
  const camera = await getIntegration(Number((await ctx.params).id) || 0), device = req.nextUrl.searchParams.get("device") ?? "";
  return req.nextUrl.searchParams.get("last") === "1" ? cameraStill(camera, device) : cameraSnapshot(camera, device, req.nextUrl.searchParams.get("seen") ?? "");
}
