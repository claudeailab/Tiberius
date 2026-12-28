import { NextRequest, NextResponse } from "next/server";
import { getIntegration } from "@/lib/integrations/store";
import { cameraSnapshot, cameraStill } from "@/lib/integrations/camera";
import { kioskDevice } from "@/lib/dashboards/allowed";
import { kioskDashboard } from "@/lib/dashboards/kiosk";

// A camera on the wall screen (?device=integrationId:deviceId; last=1: the last one there is)
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const d = await kioskDashboard(ctx.params);
  if (d instanceof NextResponse) return d;
  const ref = kioskDevice(d, req.nextUrl.searchParams.get("device") ?? "", "snapshot");
  if (!ref) return NextResponse.json({ error: "Not on this dashboard" }, { status: 403 });
  const camera = await getIntegration(ref.integrationId), device = ref.deviceId;
  return req.nextUrl.searchParams.get("last") === "1" ? cameraStill(camera, device) : cameraSnapshot(camera, device, req.nextUrl.searchParams.get("seen") ?? "");
}
