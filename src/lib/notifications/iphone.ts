import { like } from "drizzle-orm";
import { push_subscriptions } from "@/lib/db/schema";
import { seal } from "./seal";

// iPhones with the Tiberius app. Apple takes notifications for the app only from its publisher, so they go through the
// publisher's small relay (relay/), which can't read them. An iPhone is a device like any other in the table: its endpoint
// is its address at Apple, p256dh the key messages to it are sealed with
const RELAY = "https://push.tiberius-app.workers.dev/send";
const APPLE = /^https:\/\/api\.(sandbox\.)?push\.apple\.com\/3\/device\/([0-9a-f]+)$/;

// sandbox: an app installed from Xcode has other addresses than one from TestFlight or the App Store
export const iphoneEndpoint = (token: string, sandbox: boolean) => `https://api.${sandbox ? "sandbox." : ""}push.apple.com/3/device/${token}`;
export const isIphone = (endpoint: string) => APPLE.test(endpoint);
export const iphones = like(push_subscriptions.endpoint, "https://api.%push.apple.com/%");

// The status, as a push service gives it: 200, 410 when the app is gone, 0 without an answer
export async function sendToIphone(device: { endpoint: string; p256dh: string }, message: { title: string; body: string }): Promise<{ status: number; error?: string }> {
  const [, sandbox, token] = device.endpoint.match(APPLE)!;
  const reply = await fetch(RELAY, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, sandbox: !!sandbox, sealed: seal(message, device.p256dh) }), signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!reply) return { status: 0 };
  return { status: reply.status, error: reply.ok ? undefined : (await reply.json().catch(() => null))?.error };
}
