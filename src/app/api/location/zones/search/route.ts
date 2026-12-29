import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { Refused, findPlaces } from "@/lib/location/geocode";

const input = z.object({
  q: z.string().trim().min(3).max(200),
  suggest: z.literal("1").optional(),
  // Where the map is, in whole degrees (about 100 km): enough to put nearby places first
  lat: z.coerce.number().int().min(-90).max(90).optional(),
  lon: z.coerce.number().int().min(-180).max(180).optional(),
});

// Addresses for placing a zone (?suggest=1: while typing)
export async function GET(req: NextRequest) {
  await requireAccess("zones:edit");
  const parsed = input.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Type at least 3 characters" }, { status: 400 });
  const { q, suggest, lat, lon } = parsed.data;
  try {
    return NextResponse.json({ results: await findPlaces(q, { suggest: !!suggest, lat, lon }) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Refused ? e.message : "Address search didn't answer" }, { status: 424 });
  }
}
