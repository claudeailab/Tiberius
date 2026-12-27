import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { iphones } from "@/lib/db/schema";

const id = z.number().int().positive();
const own = (deviceId: number, userId: number) => and(eq(iphones.id, deviceId), eq(iphones.userId, userId));
const labelOf = async (deviceId: number, userId: number) => (await db.select({ label: iphones.label }).from(iphones).where(own(deviceId, userId)))[0]?.label;

// One of the signed-in user's own iPhones: turned on or off, or removed
export async function PATCH(req: NextRequest) {
  const user = await requireUser();
  const parsed = z.object({ id, enabled: z.boolean() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const label = await labelOf(parsed.data.id, user.id);
  if (label === undefined) return NextResponse.json({ error: "This iPhone was removed" }, { status: 404 });
  await db.update(iphones).set({ enabled: parsed.data.enabled }).where(own(parsed.data.id, user.id));
  await logAudit({ userEmail: user.email, action: parsed.data.enabled ? "enable" : "disable", resource: "notification.device", detail: `label=${label}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const user = await requireUser();
  const parsed = z.object({ id }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const label = await labelOf(parsed.data.id, user.id);
  await db.delete(iphones).where(own(parsed.data.id, user.id));
  if (label !== undefined) await logAudit({ userEmail: user.email, action: "delete", resource: "notification.device", detail: `label=${label}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
