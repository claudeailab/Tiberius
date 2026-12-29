import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { entra_groups, permission_groups } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { accessOfGroups, getGroupNames, keepsAdministrator, LAST_ADMIN, listGroups } from "@/lib/user-groups";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { deleteGroup } from "@/lib/entra-groups";
import { accessText, covers, keysOf } from "@/lib/permissions";
import { accessInput } from "@/lib/permissions-input";

const groupSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(500).optional(),
  access: accessInput.default({}),
});
const BEYOND = { error: "This is more access than you have yourself: an administrator can change it" };

export async function GET() {
  await requireAccess("security");
  return NextResponse.json({ groups: await listGroups() });
}

export async function POST(req: NextRequest) {
  const admin = await requireAccess("security");
  const body = await req.json().catch(() => null);
  const parsed = groupSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { name, description, access } = parsed.data;
  if (!covers(admin.access, access)) return NextResponse.json(BEYOND, { status: 403 });
  const [created] = await db.insert(permission_groups).values({
    name, description, permissions: JSON.stringify(keysOf(access)),
  }).$returningId();

  const ip = getClientIp(req);
  await logAudit({ userEmail: admin.email, action: "create", resource: "group", detail: `name=${name}; access=${accessText(access)}`, ip });
  return NextResponse.json({ ok: true, id: created.id });
}

export async function PUT(req: NextRequest) {
  const admin = await requireAccess("security");
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const body = await req.json().catch(() => null);
  const parsed = groupSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { description, access } = parsed.data;
  if (!covers(admin.access, access) || !covers(admin.access, await accessOfGroups([id]))) return NextResponse.json(BEYOND, { status: 403 });
  if (!await keepsAdministrator({ group: id, access })) return NextResponse.json({ error: LAST_ADMIN }, { status: 400 });
  // An Entra ID group's name is the one it has there
  const [entra] = await db.select({ name: permission_groups.name }).from(entra_groups).innerJoin(permission_groups, eq(permission_groups.id, entra_groups.groupId)).where(eq(entra_groups.groupId, id)).limit(1);
  const name = entra?.name ?? parsed.data.name;
  await db.update(permission_groups)
    .set({ name, description, permissions: JSON.stringify(keysOf(access)) })
    .where(eq(permission_groups.id, id));

  const ip = getClientIp(req);
  await logAudit({ userEmail: admin.email, action: "update", resource: "group", detail: `id=${id}; name=${name}; access=${accessText(access)}`, ip });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const admin = await requireAccess("security");
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  if (!covers(admin.access, await accessOfGroups([id]))) return NextResponse.json(BEYOND, { status: 403 });
  if (!await keepsAdministrator({ group: id })) return NextResponse.json({ error: LAST_ADMIN }, { status: 400 });
  const [name] = await getGroupNames([id]);
  await deleteGroup(id);

  const ip = getClientIp(req);
  await logAudit({ userEmail: admin.email, action: "delete", resource: "group", detail: `id=${id}; name=${name}`, ip });
  return NextResponse.json({ ok: true });
}
