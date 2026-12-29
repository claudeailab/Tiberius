import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { loadAllDevices, withDevices } from "@/lib/integrations";
import { streamDevices, wantsStream } from "@/lib/integrations/device-stream";

export const dynamic = "force-dynamic";

// Every integration's devices: as last known or, for a page that listens (Accept: text/event-stream), that and then each as
// it answers
export async function GET(req: Request) {
  await requireAccess(...DEVICES_SHOWN);
  return wantsStream(req) ? streamDevices(await withDevices()) : NextResponse.json({ groups: await loadAllDevices() });
}
