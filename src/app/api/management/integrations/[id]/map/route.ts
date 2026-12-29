import { NextRequest } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { getIntegration } from "@/lib/integrations/store";
import { vacuumMapResponse } from "@/lib/integrations/vacuum-map";

// A vacuum's map (?device=): the PNG, or its rooms with &info=1
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  await requireAccess(...DEVICES_SHOWN);
  const q = req.nextUrl.searchParams;
  return vacuumMapResponse(await getIntegration(Number((await ctx.params).id) || 0), q.get("device") ?? "", q.has("info"));
}
