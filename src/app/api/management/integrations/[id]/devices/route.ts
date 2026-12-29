import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { getIntegration } from "@/lib/integrations/store";
import { loadDevices } from "@/lib/integrations";

// The integration's devices, read live (this is also its connection check); ?search=1 (Check) also searches the local
// network for devices not found there yet
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  await requireAccess(...DEVICES_SHOWN);
  const i = await getIntegration(Number((await ctx.params).id) || 0);
  if (!i) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(await loadDevices(i, req.nextUrl.searchParams.get("search") === "1"));
}
