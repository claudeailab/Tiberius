import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { device_last } from "@/lib/db/schema";
import { decrypt, encrypt } from "@/lib/encryption";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { devices as held, subscribe } from "./hub";
import type { Device } from "./types";

// Every device's last state, kept over a restart: pages show it until the device answers again. Only pages: the hub
// itself starts empty, so nothing that changed meanwhile looks like a change happening now (flows, history)
export interface LastStates { devices: Device[]; at: string }
const kept = shared("last states", () => new Map<number, LastStates>());
const changed = shared("last states to save", () => new Set<number>());
const SAVE_EVERY = 60_000;

export const lastStates = (integrationId: number) => kept.get(integrationId);

export async function keepLastStates() {
  for (const r of await db.select().from(device_last)) {
    try { kept.set(r.integrationId, { devices: JSON.parse(decrypt(r.devices)), at: r.updatedAt.toISOString() }); } catch { /* unreadable (encryption key changed): read again */ }
  }
  subscribe(c => { if (c.result.devices.length || c.result.error === undefined) changed.add(c.integrationId); });
  setInterval(() => { saveLastStates().catch(err => console.error(`[hub] last states not saved: ${describeError(err)}`)); }, SAVE_EVERY).unref();
}

export async function saveLastStates() {
  const ids = [...changed];
  changed.clear();
  await Promise.all(ids.map(async integrationId => {
    const now = held(integrationId);
    if (!now) return;
    const row = { devices: encrypt(JSON.stringify(now.devices)), updatedAt: new Date() };
    await db.insert(device_last).values({ integrationId, ...row }).onDuplicateKeyUpdate({ set: row });
  }));
}

export async function forgetLastStates(integrationId: number) {
  kept.delete(integrationId);
  changed.delete(integrationId);
  await db.delete(device_last).where(eq(device_last.integrationId, integrationId));
}
