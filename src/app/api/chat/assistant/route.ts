import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { answer, question, stopGoing } from "@/lib/ai-chat/answer";
import { deleteTalk } from "@/lib/ai-chat/talks";
import { assistAnything } from "@/lib/chat/assistant";

export const dynamic = "force-dynamic";

// The Chat: each person has a talk of their own
export async function POST(req: NextRequest) {
  const user = await requireAccess("chat");
  const parsed = question.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  return answer(req, user, "chat", user.id, parsed.data, assistAnything);
}

// Forgets the talk; stop=1: only ends the answer it is giving
export async function DELETE(req: NextRequest) {
  const user = await requireAccess("chat");
  stopGoing(user.id);
  if (!req.nextUrl.searchParams.get("stop")) await deleteTalk("chat", user.id);
  return NextResponse.json({ ok: true });
}
