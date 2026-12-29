import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { loadAllDevices } from "@/lib/integrations";

export const dynamic = "force-dynamic";

// Every integration's devices, read live and in parallel
export async function GET() {
  await requireAccess(...DEVICES_SHOWN);
  return NextResponse.json({ groups: await loadAllDevices() });
}
