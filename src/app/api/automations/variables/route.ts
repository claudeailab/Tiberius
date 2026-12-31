import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { setVariable } from "@/lib/automations/engine";
import { variableKey } from "@/lib/automations/flow-types";
import { listFlows } from "@/lib/automations/flows";
import { allVariables, forgetVariable, makeVariable } from "@/lib/automations/memory";
import { getClientIp } from "@/lib/client-ip";

const name = z.string().trim().min(1, "Give the variable a name").max(50).regex(/^[^{}]*$/, "A name has no { or }");
const body = z.object({ name, value: z.string().trim().min(1, "Give it a value").max(255) });
const find = async (n: string) => (await allVariables(await listFlows())).find(v => variableKey(v.name) === variableKey(n));

async function write(req: NextRequest, action: "create" | "update") {
  const user = await requireAccess("flows:edit");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const v = parsed.data, was = await find(v.name);
  if (action === "create" && was) return NextResponse.json({ error: `There is a variable ${was.name} already` }, { status: 409 });
  if (action === "update" && !was) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!was) await makeVariable(v.name);
  await setVariable(was?.name ?? v.name, "set", v.value);
  await logAudit({ userEmail: user.email, action, resource: "variable", detail: `${was?.name ?? v.name}: ${v.value}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}

// The values flows keep, each with what it is now and the flows that name it
export async function GET() {
  await requireAccess("flows");
  return NextResponse.json({ variables: await allVariables(await listFlows()) });
}

// Makes one: {"name", "value"}. It stays, also while no flow names it
export const POST = (req: NextRequest) => write(req, "create");
// Gives one another value, as a flow would: the flows that wait for it start. {"name", "value"}
export const PUT = (req: NextRequest) => write(req, "update");

// Only one that no flow names: {"name"}
export async function DELETE(req: NextRequest) {
  const user = await requireAccess("flows:edit"), parsed = z.object({ name }).safeParse(await req.json().catch(() => null)), v = parsed.success ? await find(parsed.data.name) : undefined;
  if (!v) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (v.flows.length) return NextResponse.json({ error: `${v.name} is used in ${new Intl.ListFormat("en").format(v.flows)}. Take it out there first` }, { status: 409 });
  await forgetVariable(v.name);
  await logAudit({ userEmail: user.email, action: "delete", resource: "variable", detail: v.name, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
