import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { entra_groups, permission_groups } from "@/lib/db/schema";
import { getGraphToken, listDirectoryGroups } from "@/lib/entra-graph";
import { deleteGroup, listEntraGroups, syncEntraGroup } from "@/lib/entra-groups";
import { accessText, covers, keysOf } from "@/lib/permissions";
import { accessInput } from "@/lib/permissions-input";
import { describeError } from "@/lib/errors";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";

// The directory's groups that aren't here yet, A to Z
export async function GET() {
  await requireAccess("security");
  try {
    const [groups, here] = await Promise.all([getGraphToken().then(listDirectoryGroups), listEntraGroups()]);
    const added = new Set(here.map(g => g.oid));
    return NextResponse.json({ groups: groups.filter(g => !added.has(g.id)).map(g => ({ oid: g.id, name: g.displayName, description: g.description })).sort((a, b) => a.name.localeCompare(b.name)) });
  } catch (err) {
    const message = describeError(err);
    console.error(`[entra] groups: ${message}`);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

const schema = z.object({
  groups: z.array(z.object({ oid: z.string().uuid(), name: z.string().min(1).max(255) })).min(1).max(50),
  access: accessInput,
});

// Adds groups with what they open, and their members as users
export async function POST(req: NextRequest) {
  const admin = await requireAccess("security");
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { groups, access } = parsed.data;
  if (!covers(admin.access, access)) return NextResponse.json({ error: "You can't give more access than you have yourself" }, { status: 403 });
  const here = new Set((await listEntraGroups()).map(g => g.oid));
  let members = 0;
  const added: string[] = [];
  try {
    const token = await getGraphToken();
    for (const g of groups) {
      if (here.has(g.oid)) continue;
      const [{ id }] = await db.insert(permission_groups).values({ name: g.name, permissions: JSON.stringify(keysOf(access)) }).$returningId();
      await db.insert(entra_groups).values({ groupId: id, oid: g.oid });
      try { members += await syncEntraGroup(token, { groupId: id, oid: g.oid }); }
      catch (err) { await deleteGroup(id); throw err; } // its members couldn't be read: not half added
      added.push(g.name);
    }
  } catch (err) {
    const message = describeError(err);
    console.error(`[entra] group not added: ${message}`);
    return NextResponse.json({ error: message }, { status: 400 });
  } finally {
    if (added.length) await logAudit({ userEmail: admin.email, action: "create", resource: "group", detail: `entra_add; members=${members}; names=${added.join(", ")}; access=${accessText(access)}`, ip: getClientIp(req) });
  }
  return NextResponse.json({ ok: true, count: added.length, members });
}
