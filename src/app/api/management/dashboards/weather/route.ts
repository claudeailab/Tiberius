import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { describeError } from "@/lib/errors";
import { homeWeather } from "@/lib/integrations/weather";

export async function GET() {
  await requireAccess("dashboards", ...DEVICES_SHOWN);
  try {
    return NextResponse.json({ weather: await homeWeather() });
  } catch (err) {
    return NextResponse.json({ error: describeError(err) }, { status: 424 });
  }
}
