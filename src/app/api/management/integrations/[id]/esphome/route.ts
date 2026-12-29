import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { loadDevices } from "@/lib/integrations";
import { changeEsphome, removeEsphome } from "@/lib/integrations/cameras";
import { esphomeProblem, hostnameOf, renameEsphome } from "@/lib/integrations/esphome";
import { restart } from "@/lib/integrations/hub";
import { buildEsphome, esphomeInput } from "@/lib/integrations/input";
import { getIntegration } from "@/lib/integrations/store";

type Ctx = { params: Promise<{ id: string }> };

// One device of the ESPHome integration (?device=): what its form starts from, a change, its removal. Adding one is
// POST /api/management/integrations, which makes the integration with the first
async function find(req: NextRequest, ctx: Ctx) {
  const i = await getIntegration(Number((await ctx.params).id) || 0);
  const device = i?.config.provider === "esphome" ? i.config.devices.find(d => d.id === req.nextUrl.searchParams.get("device")) : undefined;
  return i && device ? { i, device } : null;
}
const gone = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET(req: NextRequest, ctx: Ctx) {
  await requireAccess("devices:edit", "integrations:edit");
  const f = await find(req, ctx);
  if (!f) return gone();
  const { name, host, key } = f.device;
  return NextResponse.json({ name, host, hasPassword: !!key, ...hostnameOf(f.i.id, f.device.id) });
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("devices:edit", "integrations:edit");
  const f = await find(req, ctx);
  if (!f) return gone();
  const parsed = esphomeInput.safeParse(await req.json().catch(() => null));
  const device = parsed.success ? buildEsphome(parsed.data, f.device) : parsed.error.issues[0]?.message ?? "Invalid input";
  if (typeof device === "string") return NextResponse.json({ error: device }, { status: 400 });
  const { hostname } = parsed.data!, was = hostnameOf(f.i.id, f.device.id).hostname, renames = !!hostname && hostname !== was;
  if (renames) {
    const problem = await renameEsphome(f.i.id, f.device.id, hostname);
    if (problem) return NextResponse.json({ error: problem }, { status: 409 });
    await logAudit({ userEmail: user.email, action: "update", resource: "device", detail: `${f.i.name} · ${device.name}: network name ${was} → ${hostname}`, ip: getClientIp(req) });
  }
  // Only its network name changed: its connection stays, the new name comes over it
  if (renames && device.name === f.device.name && device.host === f.device.host && device.key === f.device.key) return NextResponse.json({ ok: true, renames });
  await changeEsphome(f.i.id, f.device.id, was => ({ ...was, ...device }));
  await logAudit({ userEmail: user.email, action: "update", resource: "device", detail: `${f.i.name} · ${device.name}`, ip: getClientIp(req) });
  restart(f.i.id);
  await loadDevices((await getIntegration(f.i.id))!);
  return NextResponse.json({ ok: true, renames, error: renames ? undefined : esphomeProblem(f.i.id, f.device.id) });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("devices:edit", "integrations:edit");
  const f = await find(req, ctx);
  if (!f) return gone();
  await removeEsphome(f.i, f.device.id);
  await logAudit({ userEmail: user.email, action: "delete", resource: "device", detail: `${f.i.name} · ${f.device.name}`, ip: getClientIp(req) });
  restart(f.i.id);
  await loadDevices((await getIntegration(f.i.id))!);
  return NextResponse.json({ ok: true });
}
