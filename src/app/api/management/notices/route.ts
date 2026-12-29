import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { NOTICES_NEED, dismissNotices } from "@/lib/notifications/notices";

const body = z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000), dismissed: z.boolean() });

// Out of the way, or back again
export async function PUT(req: NextRequest) {
  const user = await requireAccess(...NOTICES_NEED);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  await dismissNotices(user.access, parsed.data.ids, parsed.data.dismissed);
  return NextResponse.json({ ok: true });
}
