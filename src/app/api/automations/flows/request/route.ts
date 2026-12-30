import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { tryWeb } from "@/lib/automations/engine";
import { PARAMS } from "@/lib/automations/flow-types";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";

const SHOWN = 20_000;
// Sends the web request of a flow's card now, as the card has it, and answers with what came back
export async function POST(req: NextRequest) {
  const user = await requireAccess("flows:edit");
  const parsed = PARAMS.web_request.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Finish the request first" }, { status: 400 });
  try {
    const { status, ok, text } = await tryWeb(parsed.data);
    await logAudit({ userEmail: user.email, action: "control", resource: "flow", detail: "Tried a web request", ip: getClientIp(req) });
    return NextResponse.json({ status, ok, text: text.slice(0, SHOWN) });
  } catch (err) { return NextResponse.json({ error: describeError(err) }, { status: 424 }); }
}
