// What was said to a speaker or to the microphone button, kept in the database: the last minutes are the conversation, what
// came before is for coming back to it (and for not telling the same joke twice), and what the user wants remembered stays
// until they say otherwise. The AI itself knows nothing from one question to the next. All that was said to a speaker is kept
// beside it, for people: the chat on its page
import { and, desc, eq, like, lt } from "drizzle-orm";
import type { Said } from "@/lib/ai-chat/types";
import { formatDateTime, type DateTimePrefs } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { db } from "@/lib/db";
import { voice_memory, voice_talks } from "@/lib/db/schema";
import { sendToSignedIn } from "@/lib/live";
import { shared } from "@/lib/shared";
import type { TalkLine } from "./types";

export interface Memory { said: (Pick<Said, "role" | "text"> & { at: number })[]; notes: string[] }

const CONVERSATION = 10 * 60_000, MOST = 20;   // ms, and messages, that go on as one conversation
const EARLIER = 80, SHORT = 300;               // messages from before it, and how much of each the AI gets
const NOTES = 40;
const NOTHING = (): Memory => ({ said: [], notes: [] });

// What was only done ("Done: Kitchen light on") counts for the conversation, not for later: it would push out what was told.
// The conversation goes on for as long as nobody is quiet for ten minutes
export function kept(m: Memory, now: number): { talk: Memory["said"]; earlier: Memory["said"] } {
  let from = m.said.length;
  for (let last = now; from > 0 && last - m.said[from - 1].at <= CONVERSATION; from--) last = m.said[from - 1].at;
  from = Math.max(from, m.said.length - MOST);
  const before = m.said.slice(0, from);
  const earlier = before.filter((s, n) => {
    const answer = s.role === "assistant" ? s : before[n + 1];
    return !answer || answer.role !== "assistant" || !/^(Done|Didn't work): [^\n]*$/.test(answer.text);
  });
  return { talk: m.said.slice(from), earlier: earlier.slice(-EARLIER) };
}

export function noted(notes: string[], change: { remember?: string | null; forget?: number[] | null }): string[] {
  const left = notes.filter((_, n) => !change.forget?.includes(n + 1)), more = change.remember?.trim();
  return more && !left.includes(more) ? [...left, more].slice(-NOTES) : left;
}

export function inWords(m: Memory, now: number, prefs: DateTimePrefs): string {
  const { earlier } = kept(m, now);
  return [
    m.notes.length ? `<remembered>\n${m.notes.map((n, i) => `${i + 1}. ${n}`).join("\n")}\n</remembered>` : "",
    earlier.length ? `<earlier>\n${earlier.map(s => `${formatDateTime(new Date(s.at), prefs)} ${s.role === "user" ? "User" : "You"}: ${s.text.replace(/\s+/g, " ").slice(0, SHORT)}`).join("\n")}\n</earlier>` : "",
  ].filter(Boolean).join("\n");
}

async function read(id: string): Promise<Memory> {
  const [row] = await db.select({ memory: voice_memory.memory }).from(voice_memory).where(eq(voice_memory.id, id));
  return row ? JSON.parse(row.memory) as Memory : NOTHING();
}

// One change after the other: two at once would undo each other
const turn = shared("voice memory turn", () => ({ last: Promise.resolve() as Promise<unknown> }));
function change(id: string, make: (was: Memory) => Memory): Promise<void> {
  const run = turn.last.catch(() => {}).then(async () => {
    const memory = JSON.stringify(make(await read(id))), user = id.match(/^user:(\d+)$/);
    await db.insert(voice_memory).values({ id, userId: user ? Number(user[1]) : null, memory }).onDuplicateKeyUpdate({ set: { memory } });
  });
  turn.last = run;
  return run;
}

// The conversation so far, and the rest in words for the AI
export async function recall(id: string): Promise<{ before: Said[]; past: string }> {
  const m = await read(id), now = Date.now();
  return { before: kept(m, now).talk.map(({ role, text }) => ({ role, text })), past: inWords(m, now, await getDateTimePrefs()) };
}

// by: the AI that answered, and who typed the question when it wasn't said aloud
export async function remember(id: string, more: Pick<Said, "role" | "text">[], by: { ai: string; typed?: string }) {
  const at = Date.now();
  await change(id, was => {
    const all = { ...was, said: [...was.said, ...more.map(({ role, text }) => ({ role, text: text.slice(0, 2000), at }))] };
    const { talk, earlier } = kept(all, at);
    return { ...all, said: [...earlier, ...talk] };
  });
  if (id.startsWith("user:")) return;
  await db.insert(voice_talks).values(more.map(({ role, text }) => ({ speaker: id, role, text: text.slice(0, 8000), who: role === "assistant" ? by.ai : by.typed ?? null, at: new Date(at) })));
  changed(id);
}
export async function note(id: string, what: Parameters<typeof noted>[1]) {
  await change(id, was => ({ ...was, notes: noted(was.notes, what) }));
  changed(id);
}
export async function forgetAll(id: string) {
  await change(id, NOTHING);
  await db.delete(voice_talks).where(eq(voice_talks.speaker, id));
  changed(id);
}

// ---- The chat on a speaker's page ----

const PAGE = 50;
// The pages that show it read it again
const changed = (speaker: string) => sendToSignedIn("talk", { speaker }, ["devices"]);

// The newest messages, or those before one; find: only what has these words
export async function talkOf(speaker: string, { before, find }: { before?: number; find?: string }): Promise<{ said: TalkLine[]; more: boolean; notes: string[] }> {
  const rows = await db.select().from(voice_talks)
    .where(and(eq(voice_talks.speaker, speaker), before ? lt(voice_talks.id, before) : undefined, find ? like(voice_talks.text, `%${find.replace(/[\\%_]/g, "\\$&")}%`) : undefined))
    .orderBy(desc(voice_talks.id)).limit(PAGE + 1);
  const said = rows.slice(0, PAGE).reverse().map(r => ({ id: r.id, role: r.role as TalkLine["role"], text: r.text, who: r.who, at: r.at.toISOString() }));
  return { said, more: rows.length > PAGE, notes: (await read(speaker)).notes };
}

export async function forgetNote(speaker: string, text: string) {
  await change(speaker, was => ({ ...was, notes: was.notes.filter(n => n !== text) }));
  changed(speaker);
}

// What speakers remember from before v0.1.272, which kept no chat, begins it
export async function bringTalks() {
  const has = new Set((await db.selectDistinct({ speaker: voice_talks.speaker }).from(voice_talks)).map(r => r.speaker));
  for (const row of await db.select().from(voice_memory)) {
    const { said } = JSON.parse(row.memory) as Memory;
    if (row.userId === null && said.length && !has.has(row.id)) await db.insert(voice_talks).values(said.map(({ role, text, at }) => ({ speaker: row.id, role, text, at: new Date(at) })));
  }
}

// A speaker that was removed, or every one of an integration
export async function forgetSpeakers(integrationId: number, deviceId?: string) {
  for (const [table, id] of [[voice_memory, voice_memory.id], [voice_talks, voice_talks.speaker]] as const) await db.delete(table).where(deviceId ? eq(id, `${integrationId}:${deviceId}`) : like(id, `${integrationId}:%`));
}
