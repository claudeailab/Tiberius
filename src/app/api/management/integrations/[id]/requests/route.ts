import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";
import { loadDevices } from "@/lib/integrations";
import { isRest, lastOf, sendRest } from "@/lib/integrations/rest";
import { restRequest, restRequests, restUrl } from "@/lib/integrations/rest-types";
import { getIntegration, updateIntegration } from "@/lib/integrations/store";

type Ctx = { params: Promise<{ id: string }> };
const find = async (ctx: Ctx) => { const i = await getIntegration(Number((await ctx.params).id) || 0); return i && isRest(i) ? i : null; };
const none = () => NextResponse.json({ error: "Not found" }, { status: 404 });

// A REST service's requests, and how each went the last time
export async function GET(_req: NextRequest, ctx: Ctx) {
  await requireAccess("integrations:edit");
  const i = await find(ctx);
  return i ? NextResponse.json({ requests: i.config.requests, last: lastOf(i) }) : none();
}

// All of a REST service's requests, in their order: {"requests": [{"id": 6 to 12 letters and digits, kept while the request is, "name", "method",
// "path": what follows the service's address, "body"?, "headers"?: "Name: value" lines}]}. Each is a button of the device "requests"
export async function PUT(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("integrations:edit"), i = await find(ctx);
  if (!i) return none();
  const parsed = restRequests.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const wrong = parsed.data.requests.find(r => !restUrl(i.config.url, r.path));
  if (wrong) return NextResponse.json({ error: `${wrong.name}: the path has to be on ${i.config.url}` }, { status: 400 });
  await updateIntegration(i.id, { config: { ...i.config, requests: parsed.data.requests } });
  await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `rest: ${i.name}, its requests`, ip: getClientIp(req) });
  await loadDevices((await getIntegration(i.id))!);
  return NextResponse.json({ requests: parsed.data.requests, last: lastOf(i) });
}

const sending = z.union([z.object({ id: z.string() }), z.object({ request: restRequest })]);
const SHOWN = 20_000;
// Sends one now and answers with what came back: a saved one by its {"id"}, or {"request"} as it is written, before it is saved
export async function POST(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("integrations:edit"), i = await find(ctx);
  if (!i) return none();
  const parsed = sending.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const input = parsed.data, r = "id" in input ? i.config.requests.find(x => x.id === input.id) : { ...input.request, id: i.config.requests.some(x => x.id === input.request.id) ? input.request.id : undefined };
  if (!r) return none();
  try {
    const { answer } = await sendRest(i, r);
    await logAudit({ userEmail: user.email, action: "control", resource: "integration", detail: `${i.name}: ${r.name}`, ip: getClientIp(req) });
    return NextResponse.json({ status: answer.status, ok: answer.ok, text: answer.text.slice(0, SHOWN) });
  } catch (err) { return NextResponse.json({ error: describeError(err) }, { status: 424 }); }
}
