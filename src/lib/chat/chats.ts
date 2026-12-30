// The chats of each person (Automations → Chat), as in Claude and ChatGPT. What was said in one is a talk like any other
// (ai-chat/talks.ts), by the chat's id; its page's address has its code, which the page makes up for a new one
import { and, desc, eq, notInArray } from "drizzle-orm";
import { goingOn, stopGoing } from "@/lib/ai-chat/answer";
import { deleteTalk } from "@/lib/ai-chat/talks";
import type { Said } from "@/lib/ai-chat/types";
import { db } from "@/lib/db";
import { ai_talks, chats, users } from "@/lib/db/schema";
import { CHAT_NAME, type ChatCard } from "./types";

const own = (user: number, code: string) => and(eq(chats.userId, user), eq(chats.code, code));

export const listChats = async (user: number): Promise<ChatCard[]> =>
  (await db.select().from(chats).where(eq(chats.userId, user)).orderBy(desc(chats.usedAt), desc(chats.id)))
    .map(c => ({ id: c.code, name: c.name, used: c.usedAt.toISOString(), working: !!goingOn(c.id) }));

export const getChat = async (user: number, code: string) => (await db.select().from(chats).where(own(user, code)))[0] ?? null;

// The chat a question is asked in: made with its first one, and named after it until the AI has a name for it (assistant.ts)
export async function chatFor(user: number, code: string, text: string) {
  const is = await getChat(user, code);
  if (is) await db.update(chats).set({ usedAt: new Date() }).where(eq(chats.id, is.id));
  else await db.insert(chats).ignore().values({ code, userId: user, name: text.replace(/\s+/g, " ").slice(0, CHAT_NAME), named: false, usedAt: new Date() });
  return is ?? getChat(user, code);   // null: somebody else's has this code
}

export const nameChat = (id: number, name: string) => db.update(chats).set({ name, named: true }).where(eq(chats.id, id));

export async function deleteChat(id: number) {
  stopGoing(id);
  await db.delete(chats).where(eq(chats.id, id));
  await deleteTalk("chat", id);
}

// The chats with these words in what was said, or in their name
export async function findChats(user: number, words: string): Promise<string[]> {
  const all = await db.select({ code: chats.code, name: chats.name, messages: ai_talks.messages }).from(chats)
    .leftJoin(ai_talks, and(eq(ai_talks.kind, "chat"), eq(ai_talks.targetId, chats.id))).where(eq(chats.userId, user));
  const has = (text: string) => text.toLowerCase().includes(words.toLowerCase());
  return all.filter(c => has(c.name) || (c.messages && (JSON.parse(c.messages) as Said[]).some(m => has(m.text)))).map(c => c.code);
}

// Those of people who are gone, at each start
export async function dropLeftChats() {
  await db.delete(chats).where(notInArray(chats.userId, db.select({ id: users.id }).from(users)));
  await db.delete(ai_talks).where(and(eq(ai_talks.kind, "chat"), notInArray(ai_talks.targetId, db.select({ id: chats.id }).from(chats))));
}
