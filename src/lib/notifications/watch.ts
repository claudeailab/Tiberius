import version from "../../../version.json";
import { listFlows } from "@/lib/automations/flows";
import { formatDate } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { getRawSetting, setRawSetting } from "@/lib/encryption";
import { describeError } from "@/lib/errors";
import { devices as hubDevices, subscribe } from "@/lib/integrations/hub";
import { listIntegrations, summarize } from "@/lib/integrations/store";
import { shared } from "@/lib/shared";
import { APP_NAME } from "@/lib/webapp-shared";
import { deviceFacts, flowFacts, integrationFacts, isNewer, lastsOf, unknownTo, type Fact } from "./facts";
import { KINDS, type Kind } from "./kinds";
import { keepNotices } from "./notices";
import { deliver, listeners, type Message } from "./push";

// Looks every minute at what is so (facts.ts): all of it is on the Notifications page (notices.ts), and what users can be told
// about without a flow (kinds.ts), devices that go offline and integrations that disconnect, goes to their iPhones. Each thing is told once, while it lasts; what was told is kept in the database, so a restart doesn't tell it
// again

const MINUTE = 60_000;
interface State {
  since: Record<string, number>;     // key: when it began, for what isn't told yet: a battery's day of silence outlasts a restart
  told: Record<string, number>;      // key: 0 while it lasts, then when it ended
  held: Record<string, Fact[]>;      // user: what waits for the internet
}

const isPushed = (f: Fact) => KINDS.some(k => k.value === f.kind);
const OVER = 30 * MINUTE;
const MANY: Record<Kind, string> = { offline: "devices are offline", integrations: "integrations have a problem" };
const KEPT = "notifications_told";

const g = shared("notifications", () => ({ started: false, installs: new Map<string, string>(), asked: 0, newest: "", state: null as State | null, saved: "", queue: Promise.resolve() as Promise<unknown> }));

// The newest version there is, asked at most every six hours: GitHub gets nothing but the question
const VERSION = "https://raw.githubusercontent.com/claudeailab/Tiberius/main/version.json", ASK = 6 * 3_600_000;
async function newestVersion(): Promise<string> {
  if (Date.now() - g.asked < ASK) return g.newest;
  g.asked = Date.now();
  const said = await fetch(VERSION, { signal: AbortSignal.timeout(10_000) }).then(r => r.ok ? r.json() : null).catch(() => null) as { version?: unknown } | null;
  if (typeof said?.version === "string") g.newest = said.version;
  return g.newest;
}

// Everything that is so now
async function look() {
  const [rows, flows, prefs, newest] = await Promise.all([listIntegrations(), listFlows(), getDateTimePrefs(), newestVersion()]);
  const read = new Set<string>(), facts: Fact[] = rows.flatMap(i => {
    const own = integrationFacts({ ...i, signInEnds: summarize(i).signInEnds }, Date.now(), at => formatDate(at, prefs)), held = hubDevices(i.id);
    if (!held || held.error) return own;
    read.add(String(i.id));
    return [...own, ...deviceFacts(i, held.devices)];
  });
  facts.push(...flowFacts(flows));
  if (isNewer(newest, version.version)) facts.push({ key: `tiberius|${newest}|`, kind: "tiberius", name: APP_NAME, title: `${APP_NAME} ${newest} is available`, body: `You have ${version.version}`, href: "https://claudeailab.github.io/Tiberius/guides/update/", need: "integrations" });
  return { facts, unknown: unknownTo(new Set(rows.map(i => String(i.id))), read) };
}

// Several of a kind at once (a hub without power) are one message
function together(facts: Fact[]): Message[] {
  return [...new Set(facts.map(f => f.kind))].map(kind => {
    const mine = facts.filter(f => f.kind === kind);
    if (mine.length === 1) return { title: mine[0].title, body: mine[0].body };
    return { title: `${mine.length} ${MANY[kind as Kind]}`, body: mine.slice(0, 6).map(f => f.name).join(", ") + (mine.length > 6 ? ` and ${mine.length - 6} more` : "") };
  });
}

async function load(): Promise<State> {
  const empty = { since: {}, told: {}, held: {} };
  g.saved = await getRawSetting(KEPT) ?? "";
  try { return { ...empty, ...(g.saved ? JSON.parse(g.saved) : {}) }; } catch { return empty; }
}

async function round() {
  const state = g.state ??= await load(), { since, told, held } = state, now = Date.now();
  const { facts, unknown } = await look(), so = new Set(facts.map(f => f.key));
  for (const key of Object.keys(since)) if (!so.has(key) && !unknown(key)) delete since[key];
  for (const key of Object.keys(told)) {
    if (so.has(key)) told[key] = 0;
    else if (unknown(key)) continue;
    else if (!told[key]) told[key] = now;
    if (told[key] && now - told[key] >= OVER) delete told[key];
  }
  const news = facts.filter(f => {
    since[f.key] ??= now;
    return isPushed(f) && !(f.key in told) && now - since[f.key] >= lastsOf(f);
  });
  await keepNotices(facts.map(f => ({ ...f, since: since[f.key] })).filter(f => now - f.since >= lastsOf(f)), unknown);
  if (news.length || Object.keys(held).length) {
    const all = await listeners();
    for (const f of news) told[f.key] = 0;   // only now: had the database failed above, the next round would tell it
    for (const id of Object.keys(held)) if (!all.some(l => String(l.userId) === id)) delete held[id];
    for (const { userId, prefs, devices } of all) {
      const mine = [...(held[userId] ?? []).filter(f => so.has(f.key)), ...news].filter(f => prefs[f.kind as Kind]);
      const results = await Promise.all(together(mine).map(message => deliver(devices, message)
        .catch(err => { console.error(`[notifications] ${describeError(err)}`); return { sent: 0, unreachable: true }; })));   // tried again in the next round
      if (results.some(r => r.unreachable) && results.every(r => !r.sent)) held[userId] = mine; else delete held[userId];
    }
  }
  const text = JSON.stringify(state);
  if (text !== g.saved) { await setRawSetting(KEPT, text); g.saved = text; }
}

// One round after the other: two at once would tell the same thing twice
export const lookNow = () => (g.queue = g.queue.then(round).catch(err => console.error(`[notifications] ${describeError(err)}`)));

export function startNotifier() {
  if (g.started) return;
  g.started = true;
  setInterval(lookNow, MINUTE);
  // An update that starts, ends or fails is on the page at once
  subscribe(({ integrationId, changed }) => {
    let news = false;
    for (const d of changed) {
      const key = `${integrationId}:${d.id}`, state = d.updating?.state ?? "";
      if ((g.installs.get(key) ?? "") !== state) news = true;
      if (state) g.installs.set(key, state); else g.installs.delete(key);
    }
    if (news) void lookNow();
  });
  console.log("[notifications] started");
}
