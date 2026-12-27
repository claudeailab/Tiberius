import { and, eq, inArray } from "drizzle-orm";
import webpush from "web-push";
import { db } from "@/lib/db";
import { notification_prefs, push_subscriptions, users } from "@/lib/db/schema";
import { getRawSetting, setRawSetting } from "@/lib/encryption";
import { getUserPermissions } from "@/lib/user-groups";
import { vapidKeys } from "@/lib/push-devices";
import { APP_NAME } from "@/lib/webapp-shared";
import { isIphone, sendToIphone } from "./iphone";
import { readPrefs, type NotifyPrefs } from "./kinds";

// Push needs the site's own https address (Apple refuses other subjects); a flow or an alert comes without a request, so
// the address where notifications were last turned on, or a flow saved, is kept
const ORIGIN = "automation_origin";
export async function rememberOrigin(origin: string) {
  if (await getRawSetting(ORIGIN) !== origin) await setRawSetting(ORIGIN, origin);
}

export interface Message { title: string; body: string }
type Subscription = Pick<typeof push_subscriptions.$inferSelect, "id" | "endpoint" | "p256dh" | "auth">;
export interface Listener { userId: number; prefs: NotifyPrefs; devices: Subscription[] }

// Who gets notifications: the users who can still sign in, with a device that has them on, and what each wants
export async function listeners(): Promise<Listener[]> {
  const rows = await db.select({ userId: push_subscriptions.userId, prefs: notification_prefs.prefs, id: push_subscriptions.id, endpoint: push_subscriptions.endpoint, p256dh: push_subscriptions.p256dh, auth: push_subscriptions.auth })
    .from(push_subscriptions).innerJoin(users, eq(users.id, push_subscriptions.userId)).leftJoin(notification_prefs, eq(notification_prefs.userId, push_subscriptions.userId))
    .where(and(eq(push_subscriptions.enabled, true), eq(users.disabled, false)));
  const all: Listener[] = [];
  for (const userId of new Set(rows.map(r => r.userId))) {
    if (!(await getUserPermissions(userId)).permissions.some(p => p === "administrator" || p === "user")) continue;
    const own = rows.filter(r => r.userId === userId);
    all.push({ userId, prefs: readPrefs(own[0].prefs), devices: own.map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth })) });
  }
  return all;
}

// To one browser, through its push service
async function sendToBrowser(device: Subscription, message: Message, urgent: boolean) {
  const [keys, origin] = await Promise.all([vapidKeys(), getRawSetting(ORIGIN)]);
  if (!keys) return { status: 500, error: "no keys" };
  const vapidDetails = { subject: (origin ?? "https://localhost").replace(/^http:/, "https:"), publicKey: keys.publicKey, privateKey: keys.privateKey };
  return webpush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(message), { vapidDetails, timeout: 15_000, ...(urgent ? { urgency: "high" as const } : {}) })
    .then(() => ({ status: 200, error: undefined }), err => ({ status: (err as { statusCode?: number })?.statusCode ?? 0, error: undefined }));
}

// Sends to these devices. unreachable: a push service didn't answer at all (no internet), so it may work later
export async function deliver(devices: Subscription[], message: Message, urgent = false): Promise<{ sent: number; unreachable: boolean }> {
  const told = { title: message.title || APP_NAME, body: message.body };
  const results = await Promise.all(devices.map(d => isIphone(d.endpoint) ? sendToIphone(d, told) : sendToBrowser(d, told, urgent)));
  // Devices that no longer take them are removed
  const gone = devices.filter((_, i) => [404, 410].includes(results[i].status)).map(d => d.id);
  if (gone.length) await db.delete(push_subscriptions).where(inArray(push_subscriptions.id, gone));
  for (const { status, error } of results) if (![200, 404, 410].includes(status)) console.error(`[notifications] not delivered: ${error ?? (status || "no answer from the push service")}`);
  const sent = results.filter(r => r.status === 200).length;
  return { sent, unreachable: !sent && results.some(r => r.status === 0) };
}

// A flow's notification to every device that is on; answers how many devices got it
export async function notifyFlow(title: string, message: string): Promise<number> {
  const devices = (await listeners()).flatMap(l => l.devices);
  if (!devices.length) throw new Error("No device has notifications on (Configuration → Settings → Notifications)");
  const { sent } = await deliver(devices, { title, body: message });
  if (!sent) throw new Error("The notification wasn't delivered to any device");
  return sent;
}
