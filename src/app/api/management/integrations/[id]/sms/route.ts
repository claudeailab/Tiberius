import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";
import { smsInput, smsPeople } from "@/lib/integrations/sms-types";
import { isSms, savePeople, sendSms, smsInfo } from "@/lib/integrations/smsto";
import { getIntegration } from "@/lib/integrations/store";

type Ctx = { params: Promise<{ id: string }> };
const find = async (ctx: Ctx) => { const i = await getIntegration(Number((await ctx.params).id) || 0); return i && isSms(i) ? i : null; };
const none = () => NextResponse.json({ error: "Not found" }, { status: 404 });

// SMS.to: the people a text message can go to, what is left of the credit, and the last messages Tiberius sent, with how far each is
export async function GET(_req: NextRequest, ctx: Ctx) {
  await requireAccess("integrations:edit");
  const i = await find(ctx);
  return i ? NextResponse.json(await smsInfo(i)) : none();
}

// Sends a text message (SMS), which costs money: {"to": ["p:<a person's id>" or "+357…"], "message"}
export async function POST(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("integrations:edit"), i = await find(ctx);
  if (!i) return none();
  const parsed = smsInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  try {
    const sent = await sendSms(i, parsed.data.to, parsed.data.message);
    await logAudit({ userEmail: user.email, action: "control", resource: "integration", detail: `${i.name}: text message to ${sent.join(", ")}`, ip: getClientIp(req) });
    return NextResponse.json({ sent });
  } catch (err) { return NextResponse.json({ error: describeError(err) }, { status: 424 }); }
}

// All the people a text message can go to: {"people": [{"id": 6 to 12 letters and digits, kept while the person is, "name", "number": "+357…"}]}
export async function PUT(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("integrations:edit"), i = await find(ctx);
  if (!i) return none();
  const parsed = smsPeople.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  await savePeople(i, parsed.data.people);
  await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `smsto: ${i.name}, its people`, ip: getClientIp(req) });
  return NextResponse.json({ people: parsed.data.people });
}
