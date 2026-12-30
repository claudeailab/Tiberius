import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { NOTICES_NEED, markNotices, putOff } from "@/lib/notifications/notices";
import { lookNow } from "@/lib/notifications/watch";

const WEEK = 7 * 24 * 60;
const body = z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000) }).and(z.union([z.object({ read: z.boolean() }), z.object({ later: z.number().int().min(0).max(WEEK) })]));

// Marked as read, or unread again; later: put off for so many minutes, 0: back again
export async function PUT(req: NextRequest) {
  const user = await requireAccess(...NOTICES_NEED);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const p = parsed.data;
  if ("later" in p) await putOff(user.access, p.ids, p.later); else await markNotices(user.access, p.ids, p.read);
  return NextResponse.json({ ok: true });
}

// Looks at once whether what is listed still is so, instead of within a minute
export async function POST() {
  await requireAccess(...NOTICES_NEED);
  await lookNow();
  return NextResponse.json({ ok: true });
}
