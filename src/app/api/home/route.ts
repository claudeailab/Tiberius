import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess, requireUser } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { newHome, setHome } from "@/lib/dashboards/home";
import { may } from "@/lib/permissions";
import { getDashboard, linkNumbers } from "@/lib/dashboards/store";

// What the signed-in user's Home shows: a dashboard, or null for the page made from the areas
export async function PUT(req: NextRequest) {
  const user = await requireUser();
  const parsed = z.object({ dashboardId: z.number().int().positive().nullable() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { dashboardId } = parsed.data;
  if (dashboardId !== null && !may(user.access, "dashboards")) return NextResponse.json({ error: "You don't have access to dashboards" }, { status: 403 });
  if (dashboardId !== null && !await getDashboard(dashboardId)) return NextResponse.json({ error: "This dashboard was deleted" }, { status: 404 });
  await setHome(user.id, dashboardId);
  return NextResponse.json({ ok: true });
}

// A new dashboard, shown as Home. empty: nothing on it yet, so its editor comes next
export async function POST(req: NextRequest) {
  const user = await requireAccess("dashboards:edit");
  const made = await newHome();
  if (!made) return NextResponse.json({ error: "The devices in your areas aren't answering now. Try again in a moment" }, { status: 503 });
  await setHome(user.id, made.id);
  await logAudit({ userEmail: user.email, action: "create", resource: "dashboard", detail: made.name, ip: getClientIp(req) });
  return NextResponse.json({ id: made.id, number: (await linkNumbers())[made.id], empty: made.empty });
}
