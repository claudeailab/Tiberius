import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { groupInput } from "@/lib/automations/device-groups";
import { deleteDeviceGroup, groupUses, listDeviceGroups, saveDeviceGroup } from "@/lib/automations/device-groups-store";
import { reloadFlows } from "@/lib/automations/engine";
import { getClientIp } from "@/lib/client-ip";

type Ctx = { params: Promise<{ id: string }> };

// Its name and devices, in place of those it had: every flow with it follows
export async function PUT(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("flows:edit");
  const parsed = groupInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const id = await saveDeviceGroup(Number((await ctx.params).id) || 0, parsed.data);
  if (!id) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await reloadFlows();
  await logAudit({ userEmail: user.email, action: "update", resource: "device_group", detail: parsed.data.name, ip: getClientIp(req) });
  return NextResponse.json({ id });
}

// Only one that no flow uses: a flow would stop working without a word
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("flows:edit"), id = Number((await ctx.params).id) || 0;
  const g = (await listDeviceGroups()).find(x => x.id === id);
  if (!g) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const used = (await groupUses())[id];
  if (used) return NextResponse.json({ error: `${g.name} is used in ${new Intl.ListFormat("en").format(used)}. Take it out there first` }, { status: 409 });
  await deleteDeviceGroup(id);
  await reloadFlows();
  await logAudit({ userEmail: user.email, action: "delete", resource: "device_group", detail: g.name, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
