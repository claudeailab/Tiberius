import crypto from "crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { iphones } from "@/lib/db/schema";

// An iPhone that gets one user's notifications. Its token stays on the server: idOf, a hash of it, is enough for the
// pages in the app to recognise "this iPhone"
export interface Iphone { id: number; label: string; enabled: boolean; hash: string; createdAt: string | null }

export const idOf = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function listIphones(userId: number): Promise<Iphone[]> {
  const rows = await db.select().from(iphones).where(eq(iphones.userId, userId)).orderBy(iphones.id);
  return rows.map(r => ({ id: r.id, label: r.label, enabled: r.enabled, hash: idOf(r.token), createdAt: r.createdAt?.toISOString() ?? null }));
}
