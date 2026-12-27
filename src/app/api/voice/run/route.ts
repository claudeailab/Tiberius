import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { describeError } from "@/lib/errors";
import { answered } from "@/lib/voice/abilities";

// Yes or No was pressed: what waited for it is done, or forgotten. The same as doing it on its page, which everyone signed in may
export async function POST(req: NextRequest) {
  const user = await requireUser();
  const parsed = z.object({ id: z.uuid(), yes: z.boolean() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const w = answered(`user:${user.id}`, parsed.data.id);
  if (!parsed.data.yes) return NextResponse.json({ done: [], failed: [] });
  if (!w) return NextResponse.json({ error: "That was too long ago. Say it again" }, { status: 409 });
  try { return NextResponse.json(await w.act()); }
  catch (err) { return NextResponse.json({ error: describeError(err) }, { status: 500 }); }
}
