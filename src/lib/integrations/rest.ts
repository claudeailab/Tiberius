import net from "net";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { webRequest, type Answered } from "@/lib/web-request";
import { REST_DEVICE, headersOf, requestKey, restUrl, type RestLast, type RestRequest } from "./rest-types";
import type { Integration, RestConfig } from "./store";
import type { Device } from "./types";

// A service with a REST API: its address and sign-in are kept once, its requests by name. They are the buttons of one device, so that
// a scene, a dashboard, a flow, a voice or a Stream Deck sends one like it presses any other button

export type Rest = Integration & { config: { provider: "rest" } & RestConfig };
export const isRest = (i: Integration): i is Rest => i.config.provider === "rest";

const last = shared("rest answers", () => new Map<string, RestLast>());   // "integration:request"
export const lastOf = (i: Rest) => Object.fromEntries(i.config.requests.flatMap(r => { const l = last.get(`${i.id}:${r.id}`); return l ? [[r.id, l]] : []; }));

export const secretOf = (c: RestConfig): Record<string, string> =>
  c.method === "token" ? { Authorization: `Bearer ${c.secret}` } : c.method === "login" ? { Authorization: `Basic ${Buffer.from(`${c.username}:${c.secret}`).toString("base64")}` } : c.method === "header" ? { [c.header]: c.secret } : {};

export const refusal = (url: URL, a: Answered) => a.status === 401 || a.status === 403 ? `${url.host} refuses the sign-in (${a.status})` : `${url.host} answered ${a.status}`;

export async function sendRest(i: Rest, r: Pick<RestRequest, "method" | "path" | "body" | "headers"> & { id?: string }): Promise<{ answer: Answered; url: URL }> {
  const url = restUrl(i.config.url, r.path), note = (ok: boolean, says: string) => { if (r.id) last.set(`${i.id}:${r.id}`, { at: new Date().toISOString(), ok, says }); };
  if (!url) throw new Error("The request's path isn't an address of this service");
  try {
    const answer = await webRequest({ url, method: r.method, headers: headersOf(r.headers), secret: secretOf(i.config), body: r.method === "GET" || !r.body ? undefined : r.body });
    note(answer.ok, answer.ok ? `Answered ${answer.status}` : refusal(url, answer));
    return { answer, url };
  } catch (err) { note(false, describeError(err)); throw err; }
}

// Whether somebody is there. Nothing is asked: a request could do something
const reach = (url: URL) => new Promise<void>((resolve, reject) => {
  const socket = net.connect({ host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port) || (url.protocol === "https:" ? 443 : 80), timeout: 8000 });
  socket.on("connect", () => { socket.destroy(); resolve(); });
  socket.on("timeout", () => socket.destroy(new Error(`${url.host} didn't answer in time`)));
  socket.on("error", reject);
});

export async function listRest(i: Rest): Promise<Device[]> {
  const url = restUrl(i.config.url, "");
  if (!url) throw new Error("Its address isn't a web address");
  await reach(url);
  if (!i.config.requests.length) return [];
  const answers = lastOf(i);
  return [{
    id: REST_DEVICE, name: i.name, kind: "remote", model: "REST", online: true, via: "local", controls: i.config.requests.map(r => ({ type: "button", key: requestKey(r.id), label: r.name })),
    readings: i.config.requests.flatMap(r => answers[r.id] ? [{ key: `answer:${r.id}`, label: r.name, value: answers[r.id].says, group: "diagnostic" as const }] : []),
    details: [{ label: "Address", value: i.config.url }],
  }];
}

export async function restAction(i: Rest, key: string) {
  const r = i.config.requests.find(x => requestKey(x.id) === key);
  if (!r) throw new Error("This request was removed");
  const { answer, url } = await sendRest(i, r);
  if (!answer.ok) throw new Error(refusal(url, answer));
}
