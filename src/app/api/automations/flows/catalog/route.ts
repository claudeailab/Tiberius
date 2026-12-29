import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { flowCatalog } from "@/lib/automations/catalog";

export const dynamic = "force-dynamic";

// What the flow editor offers: every device with the values it can watch, check or set; scenes, areas and flows
export async function GET() {
  await requireAccess("flows:edit");
  return NextResponse.json(await flowCatalog());
}
