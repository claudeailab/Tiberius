import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { iphones, notification_prefs, users } from "@/lib/db/schema";
import { getUserPermissions } from "@/lib/user-groups";
import { APP_NAME } from "@/lib/webapp-shared";
import { readPrefs, type NotifyPrefs } from "./kinds";
import { seal } from "./seal";

// Notifications go to the iPhone app. Apple takes them only from the app's publisher, so they go through the publisher's
// small relay (relay/), which can't read them
const RELAY = "https://push.tiberius-app.workers.dev/send";

export interface Message { title: string; body: string }
type Phone = Pick<typeof iphones.$inferSelect, "id" | "token" | "sandbox" | "publicKey">;
export interface Listener { userId: number; prefs: NotifyPrefs; devices: Phone[] }

// Who gets notifications: the users who can still sign in, with an iPhone that has them on, and what each wants
export async function listeners(): Promise<Listener[]> {
  const rows = await db.select({ userId: iphones.userId, prefs: notification_prefs.prefs, id: iphones.id, token: iphones.token, sandbox: iphones.sandbox, publicKey: iphones.publicKey })
    .from(iphones).innerJoin(users, eq(users.id, iphones.userId)).leftJoin(notification_prefs, eq(notification_prefs.userId, iphones.userId))
    .where(and(eq(iphones.enabled, true), eq(users.disabled, false)));
  const all: Listener[] = [];
  for (const userId of new Set(rows.map(r => r.userId))) {
    if (!(await getUserPermissions(userId)).length) continue;
    const own = rows.filter(r => r.userId === userId);
    all.push({ userId, prefs: readPrefs(own[0].prefs), devices: own.map(({ id, token, sandbox, publicKey }) => ({ id, token, sandbox, publicKey })) });
  }
  return all;
}

// The relay's status: 200, 410 when the app is gone, 0 without an answer
async function send({ token, sandbox, publicKey }: Phone, message: Message): Promise<{ status: number; error?: string }> {
  const reply = await fetch(RELAY, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, sandbox, sealed: seal(message, publicKey) }), signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!reply) return { status: 0 };
  return { status: reply.status, error: reply.ok ? undefined : (await reply.json().catch(() => null))?.error };
}

// Sends to these iPhones. unreachable: the relay didn't answer at all (no internet), so it may work later
export async function deliver(devices: Phone[], message: Message): Promise<{ sent: number; unreachable: boolean; error?: string }> {
  const results = await Promise.all(devices.map(d => send(d, { title: message.title || APP_NAME, body: message.body })));
  const gone = devices.filter((_, i) => results[i].status === 410).map(d => d.id);
  if (gone.length) await db.delete(iphones).where(inArray(iphones.id, gone));
  const failed = results.filter(r => ![200, 410].includes(r.status));
  for (const { status, error } of failed) console.error(`[notifications] not delivered: ${error ?? (status || "no answer from the relay")}`);
  const sent = results.filter(r => r.status === 200).length;
  return { sent, unreachable: !sent && results.some(r => r.status === 0), error: failed.find(r => r.error)?.error };
}

// The iPhones a flow tells: those of the chosen users ("user:3", also one they add later) and the chosen ones ("phone:7");
// nobody chosen: every iPhone that is on. There is always at least one
export async function flowPhones(to?: string[]): Promise<Phone[]> {
  const all = await listeners();
  if (!all.length) throw new Error("No iPhone has notifications on (in the iPhone app: Settings → Notifications)");
  if (!to?.length) return all.flatMap(l => l.devices);
  const devices = all.flatMap(l => l.devices.filter(d => to.includes(`user:${l.userId}`) || to.includes(`phone:${d.id}`)));
  if (!devices.length) throw new Error("Nobody chosen on the card has an iPhone with notifications on (in the iPhone app: Settings → Notifications)");
  return devices;
}

// Who can be chosen: the users with an iPhone, each with theirs
export interface Recipient { id: string; name: string; phones: { id: string; name: string }[] }
export async function recipients(): Promise<Recipient[]> {
  const rows = await db.select({ userId: iphones.userId, name: users.displayName, email: users.email, id: iphones.id, label: iphones.label })
    .from(iphones).innerJoin(users, eq(users.id, iphones.userId)).where(eq(users.disabled, false)).orderBy(iphones.id);
  return [...new Set(rows.map(r => r.userId))].map(id => {
    const own = rows.filter(r => r.userId === id);
    return { id: `user:${id}`, name: own[0].name || own[0].email, phones: own.map(r => ({ id: `phone:${r.id}`, name: r.label })) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// A flow's notification to them; answers how many got it
export async function notifyFlow(title: string, message: string, to?: string[]): Promise<number> {
  const { sent } = await deliver(await flowPhones(to), { title, body: message });
  if (!sent) throw new Error("The notification wasn't delivered to any iPhone");
  return sent;
}
