import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, test } from "node:test";
import relay, { Phone, Signer } from "../relay/worker.js";

// relay/worker.js with a made-up Cloudflare around it, and a made-up Apple
const pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const token = "ab".repeat(32), realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function made(apple: (url: string, init: RequestInit) => Response, allowed = true) {
  const env: Record<string, unknown> = { KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }), KEY_ID: "KEY1234567", TEAM_ID: "TEAM123456", TOPIC: "an.app", PACE: { limit: async () => ({ success: allowed }) } };
  const stores = new Map<string, Map<string, unknown>>(), asked: { url: string; init: RequestInit }[] = [];
  const space = (Kind: typeof Phone | typeof Signer) => {
    const all = new Map<string, { fetch(request: Request): Promise<Response> }>();
    return { idFromName: (name: string) => name, get: (id: string) => {
      const kept = new Map<string, unknown>();
      if (!all.has(id)) {
        stores.set(id, kept);
        all.set(id, new Kind({ storage: { get: async (k: string) => kept.get(k), put: async (k: string, v: unknown) => { kept.set(k, v); }, setAlarm: async (at: number) => { kept.set("alarm", at); }, deleteAll: async () => kept.clear() }, blockConcurrencyWhile: (work: () => unknown) => work() }, env));
      }
      return { fetch: (url: string, init?: RequestInit) => all.get(id)!.fetch(new Request(url, init)) };
    } };
  };
  env.PHONES = space(Phone);
  env.SIGNER = space(Signer);
  globalThis.fetch = (async (url: string, init: RequestInit) => { asked.push({ url, init }); return apple(url, init); }) as typeof fetch;
  const send = (body: unknown, path = "/send") => relay.fetch(new Request(`https://relay${path}`, { method: "POST", body: JSON.stringify(body) }), env) as Promise<Response>;
  return { send, asked, stores };
}

test("the relay hands a sealed message to Apple, signed", async () => {
  const { send, asked } = made(() => new Response(null, { status: 200 }));
  assert.equal((await send({ token, sealed: "AAAA" })).status, 200);
  assert.equal((await send({ token, sealed: "AAAA", sandbox: true })).status, 200);
  assert.equal(asked[0].url, `https://api.push.apple.com/3/device/${token}`);
  assert.equal(asked[1].url, `https://api.sandbox.push.apple.com/3/device/${token}`);
  const headers = asked[0].init.headers as Record<string, string>, [head, claims, signature] = headers.authorization.slice(7).split(".");
  assert.equal(headers["apns-topic"], "an.app");
  assert.equal(JSON.parse(Buffer.from(head, "base64url").toString()).kid, "KEY1234567");
  assert.equal(JSON.parse(Buffer.from(claims, "base64url").toString()).iss, "TEAM123456");
  assert.ok(crypto.verify("sha256", Buffer.from(`${head}.${claims}`), { key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
  assert.equal((asked[1].init.headers as Record<string, string>).authorization, headers.authorization, "signed once for both");
  assert.equal(JSON.parse(asked[0].init.body as string).sealed, "AAAA");
});

test("the relay refuses what isn't for it, and too much for one phone", async () => {
  const { send, asked, stores } = made(() => new Response(null, { status: 200 }));
  for (const bad of [null, {}, { token: "x", sealed: "AAAA" }, { token, sealed: "no spaces!" }, { token, sealed: "A".repeat(3401) }]) assert.equal((await send(bad)).status, 400);
  assert.equal((await send({ token, sealed: "A".repeat(9000) })).status, 413);
  assert.equal((await send({ token, sealed: "AAAA" }, "/")).status, 404);
  assert.equal(asked.length, 0);
  for (let i = 0; i < 200; i++) assert.equal((await send({ token, sealed: "AAAA" })).status, 200);
  assert.equal((await send({ token, sealed: "AAAA" })).status, 429);
  assert.equal((await send({ token: "cd".repeat(32), sealed: "AAAA" })).status, 200, "another phone isn't stopped");
  assert.deepEqual([...stores.get(token)!.keys()].sort(), ["alarm", "count"]);
  assert.equal((await made(() => new Response(null), false).send({ token, sealed: "AAAA" })).status, 429);
});

test("the relay says when a phone is gone, and doesn't count what failed", async () => {
  const say = (status: number, reason: string) => made(() => Response.json({ reason }, { status }));
  assert.equal((await say(410, "Unregistered").send({ token, sealed: "AAAA" })).status, 410);
  assert.equal((await say(400, "BadDeviceToken").send({ token, sealed: "AAAA" })).status, 410);
  const refused = say(403, "InvalidProviderToken");
  assert.equal((await refused.send({ token, sealed: "AAAA" })).status, 502);
  assert.equal(refused.stores.get(token)!.size, 0);
  assert.equal((await made(() => { throw new Error("no answer"); }).send({ token, sealed: "AAAA" })).status, 502);
});
