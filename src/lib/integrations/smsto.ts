import { desc, eq, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { sms_sent } from "@/lib/db/schema";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { logProblem } from "./log";
import { PHONE, stillOnItsWay, type SmsInfo } from "./sms-types";
import { getIntegration, listIntegrations, setIntegrationStatus, summarize, updateIntegration, type Integration, type SmsConfig } from "./store";
import type { IntegrationDevices } from "./types";

// SMS.to: text messages to any phone. It has no devices: a flow's card, its page and the AI send with it. Its reference:
// https://developers.sms.to (send and messages at api.sms.to, the balance at auth.sms.to)

export type Sms = Integration & { config: { provider: "smsto" } & SmsConfig };
export const isSms = (i: Integration): i is Sms => i.config.provider === "smsto";
export const findSms = async () => (await listIntegrations()).find(isSms) ?? null;
export const NO_SMS = "Add SMS.to in Integrations first";

const API = "https://api.sms.to", ACCOUNT = "https://auth.sms.to";
type Json = Record<string, unknown>;

export function smsProblem(status: number, body: Json | null, client = false): Error {
  const said = typeof body?.message === "string" ? body.message : "";
  // Its article "Why am I getting invalid API key or token when my key is correct"
  if (status === 401) return new Error(client ? "SMS.to doesn't accept this Client ID and secret. Copy both again from API Keys in SMS.to" : "SMS.to doesn't accept this API key. It may have ended, or be allowed only from other internet addresses: see API Keys in SMS.to");
  if (status === 402 || /balance|funds/i.test(said)) return new Error("The SMS.to account has no credit left");
  if (status === 429) return new Error("SMS.to is busy. Try again in a moment");
  return new Error(`SMS.to: ${said || `it answered with an error (${status})`}`);
}

async function ask(url: string, bearer: string | null, body?: object): Promise<{ status: number; ok: boolean; json: Json | null }> {
  const res = await fetch(url, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(20_000), headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await res.json().catch(() => null) as Json | null;
  return { status: res.status, ok: res.ok && !!json && json.success !== false, json };
}

// With a Client ID and secret, SMS.to gives a token for an hour: kept in memory, and asked for again before it ends
const tokens = shared("smsto tokens", () => new Map<string, { until: number; token: Promise<string> }>());
const idOf = (c: SmsConfig) => `${c.clientId}:${c.secret}`;
function tokenOf(c: SmsConfig): Promise<string> {
  const kept = tokens.get(idOf(c));
  if (kept && kept.until > Date.now()) return kept.token;
  let until = Date.now() + 55 * 60_000;
  const token = (async () => {
    const { status, ok, json } = await ask(`${ACCOUNT}/oauth/token`, null, { client_id: c.clientId, secret: c.secret, expires_in: 60 });
    if (!ok || typeof json?.jwt !== "string") throw smsProblem(status, json, true);
    if (typeof json.expires === "number") until = Math.min(until, Date.now() + json.expires * 55_000);
    return json.jwt;
  })();
  const entry = { get until() { return until; }, token };
  tokens.clear();   // SMS.to is one of a kind: what was signed in with before is of no use
  tokens.set(idOf(c), entry);
  token.catch(() => { if (tokens.get(idOf(c)) === entry) tokens.delete(idOf(c)); });
  return token;
}

async function call(c: SmsConfig, url: string, body?: object): Promise<Json> {
  const client = c.method === "client", once = async () => ask(url, client ? await tokenOf(c) : c.apiKey, body);
  let said = await once();
  if (client && said.status === 401) { tokens.delete(idOf(c)); said = await once(); }   // ended early: nothing was done with it
  if (!said.ok) throw smsProblem(said.status, said.json, client);
  return said.json!;
}

const balanceOf = async (c: SmsConfig) => {
  const { balance, currency } = await call(c, `${ACCOUNT}/api/balance`);
  return typeof balance === "number" || typeof balance === "string" ? `${Number(balance).toFixed(2)} ${typeof currency === "string" ? currency : ""}`.trim() : null;
};

// The connection check
export const loadSms = async (i: Sms): Promise<IntegrationDevices> => (await check(i)).result;
async function check(i: Sms): Promise<{ balance: string | null; result: IntegrationDevices }> {
  try {
    const balance = await balanceOf(i.config), message = balance ? `${balance} left` : "Ready to send";
    logProblem(`${i.id}`, "", null);
    await setIntegrationStatus(i.id, "connected", message);
    return { balance, result: { integration: summarize({ ...i, status: "connected", statusMessage: message, checkedAt: new Date() }), devices: [] } };
  } catch (err) {
    const message = describeError(err);
    logProblem(`${i.id}`, `[integration:smsto] ${i.name}`, message);
    await setIntegrationStatus(i.id, "error", message);
    return { balance: null, result: { integration: summarize({ ...i, status: "error", statusMessage: message, checkedAt: new Date() }), devices: [], error: message } };
  }
}

// At the start: added from the variables, nobody has checked it yet
export async function checkSms() {
  for (const i of (await listIntegrations()).filter(isSms)) await loadSms(i);
}

// Its page: who can be chosen, what is left, and the last messages Tiberius sent. Other programs may send with the same account
// too: theirs are never shown or kept. Reading is a check too: what it says is how it is
export async function smsInfo(i: Sms): Promise<SmsInfo> {
  const { people } = i.config, { balance, result: { integration, error } } = await check(i);
  const rows = await db.select().from(sms_sent).where(eq(sms_sent.integrationId, i.id)).orderBy(desc(sms_sent.id)).limit(15);
  if (!error) await howFar(i, rows).catch(err => console.error(`[integration:smsto] ${i.name}: ${describeError(err)}`));
  return { people, balance, integration, ...(error ? { error } : {}), sent: rows.map(r => ({ id: String(r.id), to: r.number, name: people.find(p => p.number === r.number)?.name, message: r.message, status: r.status, at: r.sentAt.toISOString() })) };
}

// How far those are that may still move: looked for by their id among the account's newest, then among what went to that number
async function howFar(i: Sms, rows: (typeof sms_sent.$inferSelect)[]) {
  const open = rows.filter(r => stillOnItsWay(r.status) && r.sentAt.getTime() > Date.now() - 3 * 86_400_000);
  const look = async (to?: string) => {
    const { data } = await call(i.config, `${API}/v2/messages?limit=15&order_by=created_at&order_direction=desc${to ? `&to=${encodeURIComponent(to)}` : ""}`);
    for (const r of open) {
      const m = (Array.isArray(data) ? data as Json[] : []).find(x => x.id === r.ref || (x.campaign_id === r.ref && x.to === r.number));
      if (typeof m?.status !== "string") continue;
      found.add(r.id);
      if (m.status === r.status) continue;
      r.status = m.status.slice(0, 30);
      await db.update(sms_sent).set({ status: r.status }).where(eq(sms_sent.id, r.id));
    }
  }, found = new Set<number>();
  if (open.length) await look();
  for (const to of new Set(open.filter(r => !found.has(r.id)).map(r => r.number))) await look(to);
}

export const forgetSms = (id: number) => db.delete(sms_sent).where(eq(sms_sent.integrationId, id));
export const deleteOldSms = () => db.delete(sms_sent).where(lt(sms_sent.sentAt, new Date(Date.now() - 90 * 86_400_000)));

export const savePeople = async (i: Sms, people: SmsConfig["people"]) => {
  const now = await getIntegration(i.id);
  if (now && isSms(now)) await updateIntegration(i.id, { config: { ...now.config, people } });
};

// To people of the list and to numbers; answers with who they are. SMS.to only takes them here: how each arrives is on its page
export async function sendSms(i: Sms, to: string[], message: string): Promise<string[]> {
  const who = to.map(x => { const p = i.config.people.find(y => `p:${y.id}` === x); return p ? { name: p.name, number: p.number } : PHONE.test(x) ? { name: x, number: x } : null; });
  if (who.some(x => !x)) throw new Error("Someone it goes to was removed from SMS.to in Integrations");
  const numbers = [...new Set(who.map(x => x!.number))];
  const { message_id, campaign_id } = await call(i.config, `${API}/sms/send`, { message, to: numbers.length === 1 ? numbers[0] : numbers, ...(i.config.sender ? { sender_id: i.config.sender } : {}) });
  // It is sent: a list that can't be written doesn't make it fail, or it would be sent again
  const ref = String(message_id ?? campaign_id ?? "").slice(0, 100), sentAt = new Date();
  await db.insert(sms_sent).values(numbers.map(number => ({ integrationId: i.id, ref, number, message, status: "", sentAt }))).catch(err => console.error(`[integration:smsto] sent, but not in its list: ${describeError(err)}`));
  return [...new Set(who.map(x => x!.name))];
}
