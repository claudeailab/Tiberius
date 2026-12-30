import { describeError } from "@/lib/errors";
import { logProblem } from "./log";
import { PHONE, type SmsInfo, type SmsSent } from "./sms-types";
import { getIntegration, listIntegrations, setIntegrationStatus, summarize, updateIntegration, type Integration, type SmsConfig } from "./store";
import type { IntegrationDevices } from "./types";

// SMS.to: text messages to any phone. It has no devices: a flow's card, its page and the AI send with it. Its reference:
// https://developers.sms.to (send and messages at api.sms.to, the balance at auth.sms.to)

export type Sms = Integration & { config: { provider: "smsto" } & SmsConfig };
export const isSms = (i: Integration): i is Sms => i.config.provider === "smsto";
export const findSms = async () => (await listIntegrations()).find(isSms) ?? null;
export const NO_SMS = "Add SMS.to in Integrations first";

const API = "https://api.sms.to", ACCOUNT = "https://auth.sms.to/api";
type Json = Record<string, unknown>;

export function smsProblem(status: number, body: Json | null): Error {
  const said = typeof body?.message === "string" ? body.message : "";
  // Its article "Why am I getting invalid API key or token when my key is correct"
  if (status === 401) return new Error("SMS.to doesn't accept this API key. It may have ended, or be allowed only from other internet addresses: see API Keys in SMS.to");
  if (status === 402 || /balance|funds/i.test(said)) return new Error("The SMS.to account has no credit left");
  if (status === 429) return new Error("SMS.to is busy. Try again in a moment");
  return new Error(`SMS.to: ${said || `it answered with an error (${status})`}`);
}

async function call(key: string, url: string, body?: object): Promise<Json> {
  const res = await fetch(url, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await res.json().catch(() => null) as Json | null;
  if (!res.ok || !json || json.success === false) throw smsProblem(res.status, json);
  return json;
}

const balanceOf = async (key: string) => {
  const { balance, currency } = await call(key, `${ACCOUNT}/balance`);
  return typeof balance === "number" || typeof balance === "string" ? `${Number(balance).toFixed(2)} ${typeof currency === "string" ? currency : ""}`.trim() : null;
};

// The connection check
export async function loadSms(i: Sms): Promise<IntegrationDevices> {
  try {
    const balance = await balanceOf(i.config.apiKey), message = balance ? `${balance} left` : "Ready to send";
    logProblem(`${i.id}`, "", null);
    await setIntegrationStatus(i.id, "connected", message);
    return { integration: summarize({ ...i, status: "connected", statusMessage: message, checkedAt: new Date() }), devices: [] };
  } catch (err) {
    const message = describeError(err);
    logProblem(`${i.id}`, `[integration:smsto] ${i.name}`, message);
    await setIntegrationStatus(i.id, "error", message);
    return { integration: summarize({ ...i, status: "error", statusMessage: message, checkedAt: new Date() }), devices: [], error: message };
  }
}

// Its page: who can be chosen, what is left, and the account's last messages
export async function smsInfo(i: Sms): Promise<SmsInfo> {
  const { people, apiKey } = i.config;
  try {
    const [balance, list] = await Promise.all([balanceOf(apiKey), call(apiKey, `${API}/v2/messages?limit=15&order_by=created_at&order_direction=desc`)]);
    const text = (v: unknown) => typeof v === "string" ? v : "";
    const sent = (Array.isArray(list.data) ? list.data as Json[] : []).filter(m => !m.type || m.type === "sms").map((m): SmsSent => {
      const to = text(m.to), when = new Date(`${text(m.sent_at) || text(m.created_at)}`.replace(" ", "T").replace(/(\d)$/, "$1Z"));   // in UTC, without saying so
      return { id: text(m.id), to, name: people.find(p => p.number === to)?.name, message: text(m.message), status: text(m.status), at: isNaN(when.getTime()) ? "" : when.toISOString() };
    });
    return { people, balance, sent };
  } catch (err) { return { people, balance: null, sent: [], error: describeError(err) }; }
}

export const savePeople = async (i: Sms, people: SmsConfig["people"]) => {
  const now = await getIntegration(i.id);
  if (now && isSms(now)) await updateIntegration(i.id, { config: { ...now.config, people } });
};

// To people of the list and to numbers; answers with who they are. SMS.to only takes them here: how each arrives is on its page
export async function sendSms(i: Sms, to: string[], message: string): Promise<string[]> {
  const who = to.map(x => { const p = i.config.people.find(y => `p:${y.id}` === x); return p ? { name: p.name, number: p.number } : PHONE.test(x) ? { name: x, number: x } : null; });
  if (who.some(x => !x)) throw new Error("Someone it goes to was removed from SMS.to in Integrations");
  const numbers = [...new Set(who.map(x => x!.number))];
  await call(i.config.apiKey, `${API}/sms/send`, { message, to: numbers.length === 1 ? numbers[0] : numbers, ...(i.config.sender ? { sender_id: i.config.sender } : {}) });
  return [...new Set(who.map(x => x!.name))];
}
