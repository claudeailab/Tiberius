import { NextRequest } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { getImage, imageResponse } from "@/lib/dashboards/store";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string; imageId: string }> }) {
  await requireAccess("dashboards");
  const { id, imageId } = await ctx.params;
  return imageResponse(await getImage(Number(id), Number(imageId)));
}
