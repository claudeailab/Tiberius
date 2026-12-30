import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { answer, question, stopGoing } from "@/lib/ai-chat/answer";
import { assistAnything } from "@/lib/chat/assistant";
import { chatFor, getChat } from "@/lib/chat/chats";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

// A question in one of the person's chats. The first one makes the chat
export async function POST(req: NextRequest, { params }: Params) {
  const user = await requireAccess("chat"), { id } = await params;
  const parsed = question.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !/^[a-z0-9]{8}$/.test(id)) return NextResponse.json({ error: parsed.error?.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const chat = await chatFor(user.id, id, parsed.data.text);
  return chat ? answer(req, user, "chat", chat.id, parsed.data, assistAnything) : NextResponse.json({ error: "This chat isn't yours" }, { status: 404 });
}

// Ends the answer it is giving
export async function DELETE(_req: NextRequest, { params }: Params) {
  const user = await requireAccess("chat"), chat = await getChat(user.id, (await params).id);
  if (chat) stopGoing(chat.id);
  return NextResponse.json({ ok: true });
}
