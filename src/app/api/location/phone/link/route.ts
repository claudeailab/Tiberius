import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { phoneKey } from "@/lib/location/people";
import { linkOfZone } from "@/lib/location/zone-types";
import { listZones } from "@/lib/location/zones";

// For the iPhone app: the key it says its person arrived or left with, and the zones it watches
export async function GET() {
  const user = await requireUser();
  const [key, zones] = await Promise.all([phoneKey(user.id), listZones()]);
  return NextResponse.json({ key, zones: zones.map(z => ({ name: z.name, link: linkOfZone(zones, z), latitude: z.latitude, longitude: z.longitude, radius: z.radius })) }, { headers: { "Cache-Control": "no-store" } });
}
