import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { closeUpdate } from "@/lib/integrations/hub";
import { DEVICES_SHOWN } from "@/lib/permissions";

// How an installation of firmware ended was seen: its message goes, on every page
export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string; deviceId: string }> }) {
  await requireAccess(...DEVICES_SHOWN);
  const { id, deviceId } = await ctx.params;
  closeUpdate(Number(id) || 0, deviceId);
  return NextResponse.json({ ok: true });
}
