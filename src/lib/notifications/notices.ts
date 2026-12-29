import { and, desc, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { notices } from "@/lib/db/schema";
import { sendToSignedIn } from "@/lib/live";
import { may, type Access, type Section } from "@/lib/permissions";
import { areaOf, type Area, type Fact } from "./facts";

// The Notifications page: every fact (facts.ts) that lasted long enough is a row for as long as it is so, then for 30 days
// under Earlier. Dismissed, it is out of the way for everyone until it happens anew

const DAY = 86_400_000, KEPT = 30 * DAY;
const AGAIN = 30 * 60_000;   // over for less than this: still the same one (a device that comes and goes)
const SHOWN = 200;           // of Earlier

export const NOTICES_NEED: Section[] = ["devices", "integrations", "flows"];
export interface Notice { id: number; area: Area; title: string; body: string; href: string; since: string; ended: string | null; dismissed: boolean }

// news: when each fact that is so began. unknown: nobody can tell now whether it is over
export async function keepNotices(facts: (Fact & { since: number })[], unknown: (key: string) => boolean) {
  const now = new Date(), before = await db.select().from(notices).where(or(isNull(notices.ended), gte(notices.ended, new Date(now.getTime() - AGAIN)))).orderBy(desc(notices.id));
  let changed = false;
  for (const f of facts) {
    const had = before.find(b => b.fact === f.key.slice(0, 255)), row = { area: areaOf(f), need: f.need, title: f.title.slice(0, 255), body: f.body.slice(0, 500), href: f.href.slice(0, 255) };
    if (!had) await db.insert(notices).values({ fact: f.key.slice(0, 255), ...row, since: new Date(f.since) });
    else if (had.ended || had.title !== row.title || had.body !== row.body || had.href !== row.href) await db.update(notices).set({ ...row, ended: null }).where(eq(notices.id, had.id));
    else continue;
    changed = true;
  }
  const so = new Set(facts.map(f => f.key.slice(0, 255))), over = before.filter(b => !b.ended && !so.has(b.fact) && !unknown(b.fact)).map(b => b.id);
  if (over.length) { await db.update(notices).set({ ended: now }).where(inArray(notices.id, over)); changed = true; }
  await db.delete(notices).where(lt(notices.ended, new Date(now.getTime() - KEPT)));
  if (changed) sendToSignedIn("notices", {}, NOTICES_NEED);
}

const mine = (access: Access) => NOTICES_NEED.filter(n => may(access, n));

// Newest first: what is so now, then what was
export async function listNotices(access: Access): Promise<{ now: Notice[]; earlier: Notice[] }> {
  const needs = mine(access);
  if (!needs.length) return { now: [], earlier: [] };
  const open = and(isNull(notices.ended), eq(notices.dismissed, false));
  const [now, rest] = await Promise.all([
    db.select().from(notices).where(and(inArray(notices.need, needs), open)).orderBy(desc(notices.since), desc(notices.id)),
    db.select().from(notices).where(and(inArray(notices.need, needs), or(eq(notices.dismissed, true), gte(notices.ended, new Date(Date.now() - KEPT))))).orderBy(desc(notices.since), desc(notices.id)).limit(SHOWN),
  ]);
  const shown = (r: typeof now[number]): Notice => ({ id: r.id, area: r.area as Area, title: r.title, body: r.body, href: r.href, since: r.since.toISOString(), ended: r.ended?.toISOString() ?? null, dismissed: r.dismissed });
  return { now: now.map(shown), earlier: rest.map(shown) };
}

export async function dismissNotices(access: Access, ids: number[], dismissed: boolean) {
  const needs = mine(access);
  if (needs.length) await db.update(notices).set({ dismissed }).where(and(inArray(notices.id, ids), inArray(notices.need, needs)));
  sendToSignedIn("notices", {}, NOTICES_NEED);
}
