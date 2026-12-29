import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { wordsSaid } from "@/lib/integrations/history";

export const dynamic = "force-dynamic";

// What a device was seen to say, by the value's name ({ "State": ["Cleaning", …] }): offered where a card asks for a value
export async function GET(req: NextRequest) {
  await requireAccess("flows:edit");
  const m = (req.nextUrl.searchParams.get("device") ?? "").match(/^(\d+):(.{1,100})$/);
  if (!m) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  return NextResponse.json(await wordsSaid(Number(m[1]), m[2]));
}
