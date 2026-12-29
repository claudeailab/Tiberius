import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { writeNotification } from "@/lib/automations/ai-notify";
import { describeError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const input = z.object({ ai: z.number().int().nonnegative(), instructions: z.string().trim().min(1).max(2000), flow: z.string().max(100) });

// An example of what the AI would write in a notification now; nothing is sent
export async function POST(req: NextRequest) {
  await requireAccess("flows:edit");
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Say what it should tell you first" }, { status: 400 });
  try { return NextResponse.json({ text: await writeNotification({ ...parsed.data, trigger: "Nothing yet: this is an example for the person who makes the flow. Write it as if the flow had just started", steps: [] }) }); }
  catch (err) { return NextResponse.json({ error: `The AI didn't write it: ${describeError(err)}` }, { status: 502 }); }
}
