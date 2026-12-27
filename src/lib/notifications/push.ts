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
    if (!(await getUserPermissions(userId)).permissions.some(p => p === "administrator" || p === "user")) continue;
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

// Every iPhone that is on; there is always at least one
export async function flowPhones(): Promise<Phone[]> {
  const devices = (await listeners()).flatMap(l => l.devices);
  if (!devices.length) throw new Error("No iPhone has notifications on (in the iPhone app: Settings → Notifications)");
  return devices;
}

// A flow's notification to all of them; answers how many got it
export async function notifyFlow(title: string, message: string): Promise<number> {
  const devices = await flowPhones();
  const { sent } = await deliver(devices, { title, body: message });
  if (!sent) throw new Error("The notification wasn't delivered to any iPhone");
  return sent;
}
