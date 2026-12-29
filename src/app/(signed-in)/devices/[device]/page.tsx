import { notFound } from "next/navigation";
import { requireAccess } from "@/lib/auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { integrations } from "@/lib/db/schema";
import { idOf } from "@/lib/numbers";
import { openDevice } from "@/lib/integrations";
import { heldReady } from "@/lib/integrations/camera-ready";
import { deviceEvents } from "@/lib/integrations/history";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { getIntegration, isAlone, summarize } from "@/lib/integrations/store";
import { pageWrapper } from "@/lib/ui-conventions";
import { DevicePage } from "@/components/integrations/DevicePage";

export const dynamic = "force-dynamic";

// /devices/{integration's number}-{device id}: one device, read live
export default async function Page({ params }: { params: Promise<{ device: string }> }) {
  await requireAccess(...DEVICES_SHOWN);
  const raw = (await params).device;
  let segment = raw;
  try { segment = decodeURIComponent(raw); } catch { /* already plain */ }
  const dash = segment.indexOf("-");
  const integration = dash > 0 ? await getIntegration(await idOf(integrations, segment.slice(0, dash))) : null;
  if (!integration) notFound();
  const deviceId = segment.slice(dash + 1);
  const known = openDevice(integration, deviceId);
  const [alone, ready, events] = await Promise.all([isAlone(integration), heldReady(integration.id, deviceId), deviceEvents(integration.id, deviceId, 1, DEFAULT_PAGE_SIZE)]);
  return (
    <div className={pageWrapper}>
      <DevicePage key={`${integration.id}:${deviceId}`} integration={summarize(integration)} known={known && { ...known, ...events }} alone={alone} ready={ready} deviceId={deviceId} />
    </div>
  );
}
