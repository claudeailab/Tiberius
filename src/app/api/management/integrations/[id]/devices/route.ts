import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { getIntegration } from "@/lib/integrations/store";
import { loadDevices } from "@/lib/integrations";
import { streamDevices, wantsStream } from "@/lib/integrations/device-stream";

// The integration's devices, read live (this is also its connection check); ?search=1 (Check) also searches the local
// network for devices not found there yet. A page that listens gets each device as it answers
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  await requireAccess(...DEVICES_SHOWN);
  const i = await getIntegration(Number((await ctx.params).id) || 0);
  if (!i) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const search = req.nextUrl.searchParams.get("search") === "1";
  return wantsStream(req) ? streamDevices([i], search) : NextResponse.json(await loadDevices(i, search));
}
