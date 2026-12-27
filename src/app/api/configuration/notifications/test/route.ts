import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { iphones } from "@/lib/db/schema";
import { deliver } from "@/lib/notifications/push";

// A test notification to one of the signed-in user's own iPhones that is on
export async function POST(req: NextRequest) {
  const user = await requireUser();
  const parsed = z.object({ id: z.number().int().positive() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const devices = await db.select().from(iphones).where(and(eq(iphones.id, parsed.data.id), eq(iphones.userId, user.id), eq(iphones.enabled, true)));
  if (!devices.length) return NextResponse.json({ error: "Turn on notifications on this iPhone first" }, { status: 400 });
  const { sent, unreachable, error } = await deliver(devices, { title: "", body: "Notifications work on this iPhone" });
  if (!sent) return NextResponse.json({ error: unreachable ? "Nothing answered. Check this server's internet connection." : error ? `It wasn't delivered: ${error}` : "This iPhone no longer takes notifications. Close the app, open it and turn them on again." }, { status: 502 });
  return NextResponse.json({ ok: true });
}
