import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { findChats, listChats } from "@/lib/chat/chats";

export const dynamic = "force-dynamic";

// A person's chats, newest first; find=words: the ids of those in which that was said
export async function GET(req: NextRequest) {
  const user = await requireAccess("chat"), find = req.nextUrl.searchParams.get("find")?.trim();
  return NextResponse.json(find ? { found: await findChats(user.id, find) } : { chats: await listChats(user.id) });
}
