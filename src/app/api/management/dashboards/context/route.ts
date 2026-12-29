import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { listScenes } from "@/lib/automations/scenes";
import { readPeople } from "@/lib/dashboards/people";
import { listFloorplans } from "@/lib/floorplan/store";
import { listZones } from "@/lib/location/zones";

// What the editor offers besides devices: scenes for Button cards, zones for Map cards, people and the floorplans
export async function GET() {
  await requireAccess("dashboards:edit", "floorplans");
  const [scenes, zones, people, plans] = await Promise.all([listScenes(), listZones(), readPeople(), listFloorplans()]);
  return NextResponse.json({ scenes: scenes.map(s => ({ id: s.id, name: s.name })), zones, people, plans });
}
