import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, min, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { notices, notices_later } from "@/lib/db/schema";
import { devices as hubDevices } from "@/lib/integrations/hub";
import { listIntegrations } from "@/lib/integrations/store";
import { listAreas } from "@/lib/location/areas";
import { sendToSignedIn } from "@/lib/live";
import { may, type Access, type Section } from "@/lib/permissions";
import { updateButton, updateNote } from "@/lib/integrations/firmware";
import { aboutOf, areaOf, type Fact } from "./facts";
import { HISTORY_DAYS, daysOf, type Notice } from "./rows";

// The Notifications page: every fact (facts.ts) that lasted long enough is a row for as long as it is so, then for 30 days
// under History. Marked as read, it is there too, for everyone, until it happens anew; Later, it is put off until then

const DAY = 86_400_000, KEPT = HISTORY_DAYS * DAY;
const AGAIN = 30 * 60_000;   // over for less than this: still the same one (a device that comes and goes)
const SHOWN = 200;           // of History

export const NOTICES_NEED: Section[] = ["devices", "integrations", "flows"];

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
  const again = await db.delete(notices_later).where(lte(notices_later.until, now));   // its time has come
  if (again[0].affectedRows) changed = true;
  if (changed) sendToSignedIn("notices", {}, NOTICES_NEED);
}

const mine = (access: Access) => NOTICES_NEED.filter(n => may(access, n));

type Stored = typeof notices.$inferSelect;

// What is known about what a notice is about, and what can be done from here
async function describe(all: Stored[]): Promise<(n: Stored) => Pick<Notice, "about" | "device" | "update" | "note" | "updating" | "of">> {
  if (!all.length) return () => ({ about: [], of: 0 });
  const [integrations, areas] = await Promise.all([listIntegrations(), listAreas()]);
  return n => {
    const { id, device } = aboutOf(n.fact), i = n.need === "flows" ? undefined : integrations.find(x => x.id === id), d = device !== undefined && hubDevices(id)?.devices.find(x => x.id === device);
    const area = device !== undefined && areas.find(a => a.devices.includes(`${id}:${device}`))?.name, of = (label: RegExp) => d && [...d.details, ...d.readings].find(r => label.test(r.label))?.value;
    const about = [["Area", area], ["Integration", i?.name], ["Model", d && d.model], ["Battery", of(/^battery( level)?$/i)], ["Firmware", of(/^(firmware|version|firmware version)$/i)], ["Address", d && d.ip]];
    return { of: id, about: about.flatMap(([label, value]) => label && value ? [{ label, value }] : []), ...(d && { device: { id: d.id, name: d.name, kind: d.kind }, update: updateButton(d)?.key, note: updateNote(d), updating: d.updating }) };
  };
}

// Newest first: what is so now, what was put off, then what was
export async function listNotices(access: Access): Promise<{ now: Notice[]; later: Notice[]; earlier: Notice[] }> {
  const needs = mine(access);
  if (!needs.length) return { now: [], later: [], earlier: [] };
  const open = and(isNull(notices.ended), eq(notices.dismissed, false)), order = [desc(notices.since), desc(notices.id)];
  const [so, rest, off, [first]] = await Promise.all([
    db.select().from(notices).where(and(inArray(notices.need, needs), open)).orderBy(...order),
    db.select().from(notices).where(and(inArray(notices.need, needs), or(eq(notices.dismissed, true), gte(notices.ended, new Date(Date.now() - KEPT))))).orderBy(...order).limit(SHOWN),
    db.select().from(notices_later).where(gt(notices_later.until, new Date())),
    db.select({ at: min(notices.since) }).from(notices).where(isNotNull(notices.since)),
  ]);
  const before = so.length ? await db.select({ fact: notices.fact, since: notices.since, ended: notices.ended }).from(notices).where(inArray(notices.fact, so.map(n => n.fact))) : [];
  const tell = await describe([...so, ...rest]), now = Date.now();
  const shown = (r: Stored): Notice => ({
    id: r.id, kind: aboutOf(r.fact).kind, area: r.area as Notice["area"], title: r.title, body: r.body, href: r.href, since: r.since.toISOString(), ended: r.ended?.toISOString() ?? null, read: r.dismissed,
    later: off.find(l => l.noticeId === r.id)?.until.toISOString() ?? null, ...tell(r),
  });
  const all = so.map(r => ({ ...shown(r), ...(r.area !== "update" && { days: daysOf(before.filter(b => b.fact === r.fact), first?.at ?? r.since, now), times: before.filter(b => b.fact === r.fact).length }) }));
  return { now: all.filter(n => !n.later), later: all.filter(n => n.later), earlier: rest.map(shown) };
}

const theirs = (access: Access, ids: number[]) => and(inArray(notices.id, ids), inArray(notices.need, mine(access)));

export async function markNotices(access: Access, ids: number[], read: boolean) {
  if (mine(access).length) await db.update(notices).set({ dismissed: read }).where(theirs(access, ids));
  sendToSignedIn("notices", {}, NOTICES_NEED);
}

// Puts them off for so many minutes; 0: back at once
export async function putOff(access: Access, ids: number[], minutes: number) {
  const own = mine(access).length ? (await db.select({ id: notices.id }).from(notices).where(theirs(access, ids))).map(n => n.id) : [];
  if (own.length) {
    await db.delete(notices_later).where(inArray(notices_later.noticeId, own));
    if (minutes) await db.insert(notices_later).values(own.map(noticeId => ({ noticeId, until: new Date(Date.now() + minutes * 60_000) })));
  }
  sendToSignedIn("notices", {}, NOTICES_NEED);
}
