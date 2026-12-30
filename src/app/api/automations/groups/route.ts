import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { groupInput } from "@/lib/automations/device-groups";
import { groupUses, listDeviceGroups, saveDeviceGroup } from "@/lib/automations/device-groups-store";
import { reloadFlows } from "@/lib/automations/engine";
import { getClientIp } from "@/lib/client-ip";

// The groups of devices for flows, and the names of the flows that use each
export async function GET() {
  await requireAccess("flows");
  const [groups, uses] = await Promise.all([listDeviceGroups(), groupUses()]);
  return NextResponse.json({ groups, uses });
}

// Makes a group: {"name", "members": [{"device": "integrationId:deviceId", "key"?: one switch of a device that has several}]}
export async function POST(req: NextRequest) {
  const user = await requireAccess("flows:edit");
  const parsed = groupInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const id = await saveDeviceGroup(null, parsed.data);
  await reloadFlows();
  await logAudit({ userEmail: user.email, action: "create", resource: "device_group", detail: parsed.data.name, ip: getClientIp(req) });
  return NextResponse.json({ id });
}
