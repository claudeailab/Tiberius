import { strict as assert } from "node:assert";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { headerOf, headersOf, newRequestId, pickFrom, restRequest, restUrl, valuesIn } from "@/lib/integrations/rest-types";
import { secretOf } from "@/lib/integrations/rest";
import { cleanPhone, smsInput, smsParts, smsPeople, smsState } from "@/lib/integrations/sms-types";
import { smsProblem } from "@/lib/integrations/smsto";
import { REWRITE, type Item, type To } from "@/lib/transfer/file";
import { atHome, webRequest } from "@/lib/web-request";

test("a phone number as people write it, and only a whole one", () => {
  assert.equal(cleanPhone("+44 (7700) 900-123"), "+447700900123");
  assert.equal(cleanPhone("0044 7700 900123"), "+447700900123");
  assert.equal(smsPeople.safeParse({ people: [{ id: "alex0001", name: "Alex", number: "07700 900123" }] }).success, false);
  assert.equal(smsPeople.parse({ people: [{ id: "alex0001", name: " Alex ", number: "+44 7700 900123" }] }).people[0].number, "+447700900123");
  assert.equal(smsInput.safeParse({ to: ["p:alex0001", "+447700900123"], message: "Hello" }).success, true);
  for (const to of [[], ["alex"], ["07700900123"]]) assert.equal(smsInput.safeParse({ to, message: "Hello" }).success, false);
});

test("as how many messages a text is paid", () => {
  assert.deepEqual(["", "a".repeat(160), "a".repeat(161), "a".repeat(307), "ω".repeat(70), "ω".repeat(71), "€".repeat(81), "🙂".repeat(35), "🙂".repeat(36)].map(smsParts), [1, 1, 2, 3, 1, 2, 2, 1, 2]);
});

test("SMS.to's own words become plain ones", () => {
  assert.match(smsProblem(401, { message: "Invalid API Key or Token" }).message, /doesn't accept this API key/);
  assert.match(smsProblem(400, { message: "Not enough balance" }).message, /no credit left/);
  assert.match(smsProblem(422, { message: "Sender is wrong" }).message, /^SMS\.to: Sender is wrong$/);
  assert.equal(smsState("delivered").label, "Delivered");
  assert.equal(smsState("something new").label, "On its way");
});

test("a request stays on its service's address", () => {
  assert.equal(restUrl("https://api.example.com/v1/", "/lights/1?on=1")?.href, "https://api.example.com/v1/lights/1?on=1");
  assert.equal(restUrl("https://api.example.com/v1", "")?.href, "https://api.example.com/v1");
  assert.equal(restUrl("https://api.example.com/v1", "?a=1")?.href, "https://api.example.com/v1?a=1");
  for (const path of ["//other.example.com/x", "https://other.example.com/x", "@other.example.com/x"]) assert.equal(new URL(restUrl("https://api.example.com", path) ?? "https://api.example.com").host, "api.example.com", path);
  assert.equal(restUrl("ftp://api.example.com", "/x"), null);
});

test("headers, one on each line, and how a service is signed in to", () => {
  assert.deepEqual(headersOf("Accept: text/plain\n\nX-Time: 10:30"), { Accept: "text/plain", "X-Time": "10:30" });
  for (const bad of ["no colon", ": empty", "Bad name: x", "X: a\rb"]) assert.equal(headerOf(bad), null, bad);
  assert.equal(restRequest.safeParse({ id: newRequestId(), name: "x", method: "GET", path: "/", headers: "nonsense" }).success, false);
  const c = { url: "https://api.example.com", username: "me", header: "X-API-Key", secret: "s", requests: [] };
  assert.deepEqual(secretOf({ ...c, method: "token" }), { Authorization: "Bearer s" });
  assert.deepEqual(secretOf({ ...c, method: "login" }), { Authorization: "Basic bWU6cw==" });
  assert.deepEqual(secretOf({ ...c, method: "header" }), { "X-API-Key": "s" });
  assert.deepEqual(secretOf({ ...c, method: "none" }), {});
});

test("one value of an answer, and all there are to choose from", () => {
  const text = JSON.stringify({ size: "12 GB", days: [{ rain: 3 }, { rain: 0 }], ok: true, none: null });
  assert.deepEqual(valuesIn(text), [{ path: "size", value: "12 GB" }, { path: "days[0].rain", value: "3" }, { path: "days[1].rain", value: "0" }, { path: "ok", value: "true" }]);
  for (const v of valuesIn(text)) assert.equal(pickFrom(text, v.path), v.value);
  assert.equal(pickFrom(text, "days"), '[{"rain":3},{"rain":0}]');
  for (const [t, p] of [[text, "size.x"], [text, "none"], [text, "constructor"], ["plain", "a"]]) assert.equal(pickFrom(t, p), null, p);
  assert.deepEqual(valuesIn("plain"), []);
});

test("own certificates only at home", () => {
  for (const h of ["192.0.2.1", "example.com", "172.32.0.1", "100.128.0.1", "home.example.com"]) assert.equal(atHome(h), false, h);
  for (const h of ["10.0.0.2", "127.0.0.1", "nas", "nas.local", "[fd00::1]", "172.16.0.1"]) assert.equal(atHome(h), true, h);
});

test("the sign-in isn't sent to an address it leads to, and what was sent isn't sent again", async () => {
  const got: string[] = [], listen = (s: http.Server) => new Promise<number>(r => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));
  const note = (name: string, q: http.IncomingMessage) => got.push(`${name} ${q.method} ${q.url} ${q.headers.authorization ?? "-"} ${q.headers["content-type"] ?? "-"}`);
  const other = http.createServer((q, s) => { note("other", q); s.statusCode = 404; s.end("nothing"); }), otherPort = await listen(other);
  const first = http.createServer((q, s) => { note("first", q); s.writeHead(q.url === "/a" ? 302 : 200, q.url === "/a" ? { location: `http://127.0.0.1:${otherPort}/b` } : {}); s.end("fine"); }), port = await listen(first);
  const send = (path: string) => webRequest({ url: new URL(`http://127.0.0.1:${port}${path}`), method: "POST", secret: { Authorization: "Bearer s" }, body: '{"a":1}' });
  try {
    assert.deepEqual(await send("/x"), { status: 200, ok: true, text: "fine" });
    assert.deepEqual(await send("/a"), { status: 404, ok: false, text: "nothing" });
  } finally { first.close(); other.close(); }
  assert.deepEqual(got, ["first POST /x Bearer s application/json", "first POST /a Bearer s application/json", "other GET /b - -"]);
});

test("in another home a request is found by its name, wherever its button is used", () => {
  const same = (id: number) => id, to: To = { device: (_, deviceId) => ({ integrationId: 9, deviceId }), integration: () => 9, request: (_, id) => `new-${id}`, phone: id => id, person: same, zone: same, area: same, scene: same, group: same, flow: same, plan: same, image: same };
  const action = { integrationId: 2, deviceId: "requests", deviceName: "Backup server", key: "request:start001", label: "Start" };
  assert.deepEqual(REWRITE.scenes({ id: 1, name: "Night", icon: "moon", actions: [action, { ...action, deviceId: "lamp" }] } as Item["scenes"], to).actions.map(a => [a.integrationId, a.key]), [[9, "request:new-start001"], [9, "request:start001"]]);
  const card = (params: object) => REWRITE.flows({ id: 1, name: "x", enabled: true, graph: { cards: [{ id: "a", type: "device_set", x: 0, y: 0, params }], wires: [] } } as unknown as Item["flows"], to).graph.cards[0].params;
  assert.deepEqual(card({ device: "2:requests", key: "request:start001", value: true }), { device: "9:requests", key: "request:new-start001", value: true });
  assert.deepEqual(card({ parts: [{ device: "2:requests", key: "answer:start001" }, { device: "2:lamp", key: "on" }] }), { parts: [{ device: "9:requests", key: "answer:new-start001" }, { device: "9:lamp", key: "on" }] });
  const page = REWRITE.dashboards({ id: 1, name: "x", grid: 24, pages: [{ id: "p", name: "p", cards: [{ entity: { integrationId: 2, deviceId: "requests", control: "request:start001" } }] }] } as unknown as Item["dashboards"], to);
  assert.deepEqual(page.pages[0].cards[0].entity, { integrationId: 9, deviceId: "requests", control: "request:new-start001" });
});
