import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { goingOn } from "@/lib/ai-chat/answer";
import { getTalk } from "@/lib/ai-chat/talks";
import { deleteChat, getChat, nameChat } from "@/lib/chat/chats";
import { CHAT_NAME, type ChatTalk } from "@/lib/chat/types";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: "This chat was deleted" }, { status: 404 });
const body = z.object({ name: z.string().trim().min(1, "Give it a name").max(CHAT_NAME) });

// What was said in one of the person's chats
export async function GET(_req: NextRequest, { params }: Params) {
  const user = await requireAccess("chat"), chat = await getChat(user.id, (await params).id);
  if (!chat) return gone();
  const working = goingOn(chat.id);   // before the talk: an answer that ends in between is in it
  return NextResponse.json({ said: await getTalk("chat", chat.id), working } satisfies ChatTalk);
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const user = await requireAccess("chat"), chat = await getChat(user.id, (await params).id);
  if (!chat) return gone();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  await nameChat(chat.id, parsed.data.name);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const user = await requireAccess("chat"), chat = await getChat(user.id, (await params).id);
  if (!chat) return gone();
  await deleteChat(chat.id);
  return NextResponse.json({ ok: true });
}
