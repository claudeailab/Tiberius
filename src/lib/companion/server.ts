import { timingSafeEqual } from "crypto";
import type { IncomingMessage } from "http";
import type { Duplex } from "stream";
import { WebSocketServer, type WebSocket } from "ws";
import { listFlows, getFlow, setFlowEnabled } from "@/lib/automations/flows";
import { startsOf } from "@/lib/automations/flow-types";
import { listScenes, getScene, runScene } from "@/lib/automations/scenes";
import { describeError } from "@/lib/errors";
import { HOME_ASSISTANT } from "@/lib/home-assistant";
import { controlDevice } from "@/lib/integrations/control";
import { devices as lastRead, subscribe } from "@/lib/integrations/hub";
import { getIntegration, listIntegrations, setIntegrationStatus, summarize, type Integration } from "@/lib/integrations/store";
import { isDeviceless, type IntegrationDevices } from "@/lib/integrations/types";
import { listAreas, type AreaRow } from "@/lib/location/areas";
import { sendToSignedIn } from "@/lib/live";
import { shared } from "@/lib/shared";
import { SERVICES, areaGroup, entitiesOf, homeEntities, type Data, type Entity, type Order } from "./entities";
import { forgetEntityIds, isGiven, keepOnly, withIds } from "./ids";
import { hashOf } from "./token";

// Bitfocus Companion (Stream Deck buttons): it has a connection for Home Assistant, which asks for an address and an access
// token and then talks over a WebSocket, /api/websocket. Tiberius answers it the same way
// (developers.home-assistant.io/docs/api/websocket), so every action, feedback and variable of that connection works here.
// Only with the token of a Companion integration; nothing is read or sent before it

type Known = Entity & { id: string; since: number };
interface Client { ws: WebSocket; integrationId: number; name: string; ip: string; entities: Map<number, Set<string> | null>; alive: boolean }   // entities: its subscriptions; null: every entity

const g = shared("companion", () => ({
  clients: new Set<Client>(), now: new Map<string, Known>(), areas: [] as AreaRow[],
  work: Promise.resolve() as Promise<unknown>, timer: undefined as NodeJS.Timeout | undefined, listening: false,
}));

const HOME_EVERY = 15_000, SIGN_IN_WITHIN = 10_000, MOST_WAITING = 20, BACK_WITHIN = 8000;
const HOME = ["scene", "input_boolean", "script"], GROUP = ["group"];

// ---- What there is ----

// One change after the other: names are given once
const inTurn = <T>(job: () => Promise<T>): Promise<T> => { const p = g.work.then(job); g.work = p.catch(err => console.error(`[companion] ${describeError(err)}`)); return p; };
const said = (e: Known) => ({ s: e.state, a: { ...e.attributes, friendly_name: e.name } as Data, c: "tiberius", lc: e.since });

// The entities of one part of the home (a device's integration, scenes and flows, areas) are now these: Companions hear what differs
async function setPart(mine: (ref: string) => boolean, list: Entity[]) {
  const before = new Map([...g.now].filter(([, e]) => mine(e.ref))), add: Data = {}, change: Data = {};
  for (const e of await withIds(list)) {
    const was = before.get(e.id), next: Known = { ...e, since: was?.state === e.state ? was.since : Date.now() / 1000 };
    before.delete(e.id);
    g.now.set(e.id, next);
    if (!was) { add[e.id] = said(next); continue; }
    const old = said(was).a, now = said(next).a;
    const lost = Object.keys(old).filter(k => !(k in now)), a = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(old[k]) !== JSON.stringify(v)));
    if (was.state === next.state && !lost.length && !Object.keys(a).length) continue;
    change[e.id] = { "+": { ...was.state !== next.state ? { s: next.state, lc: next.since } : { lu: Date.now() / 1000 }, ...Object.keys(a).length ? { a } : {} }, ...lost.length ? { "-": { a: lost } } : {} };
  }
  for (const id of before.keys()) g.now.delete(id);
  tell(add, change, [...before.keys()]);
}

function tell(a: Data, c: Data, r: string[]) {
  for (const client of g.clients) for (const [id, only] of client.entities) {
    const mine = (all: Data) => only ? Object.fromEntries(Object.entries(all).filter(([k]) => only.has(k))) : all, removed = only ? r.filter(k => only.has(k)) : r;
    const event = { ...Object.keys(mine(a)).length ? { a: mine(a) } : {}, ...Object.keys(mine(c)).length ? { c: mine(c) } : {}, ...removed.length ? { r: removed } : {} };
    if (Object.keys(event).length) send(client.ws, { id, type: "event", event });
  }
}

const setDevices = async (integrationId: number, devices: IntegrationDevices["devices"]) => {
  await setPart(ref => ref.split("|")[1].startsWith(`${integrationId}:`), devices.flatMap(d => entitiesOf(integrationId, d)));
  await setGroups();
};
const setGroups = () => setPart(ref => ref.startsWith("group|"), g.areas.flatMap(a => {
  const members = [...g.now.values()].filter(e => e.domain === "light" && e.device && a.devices.includes(`${e.device.integrationId}:${e.device.id}`));
  return members.length ? [areaGroup(a, members)] : [];
}));
async function setHome() {
  const [scenes, flows, areas] = await Promise.all([listScenes(), listFlows(), listAreas()]), list = homeEntities(scenes, flows);
  g.areas = areas;
  await setPart(ref => HOME.includes(ref.split("|")[0]), list);
  await setGroups();
  await keepOnly([...HOME, ...GROUP], new Set([...list.map(e => e.ref), ...areas.map(a => `group|${a.id}`)]));
}

// Kept only while a Companion is connected
function begin() {
  if (!g.listening) {
    g.listening = true;
    subscribe(c => { if (g.clients.size) void inTurn(() => setDevices(c.integrationId, c.result.devices)); });
  }
  if (g.timer) return;
  g.timer = setInterval(() => {
    void inTurn(setHome);
    for (const c of g.clients) { if (!c.alive) { c.ws.terminate(); continue; } c.alive = false; c.ws.ping(); }
  }, HOME_EVERY);
  void inTurn(async () => {
    await setHome();
    for (const i of await listIntegrations()) if (!isDeviceless(i.config.provider)) await setDevices(i.id, lastRead(i.id)?.devices ?? []);
  });
}
function end() {
  clearInterval(g.timer);
  g.timer = undefined;
  void inTurn(async () => { if (!g.clients.size) g.now.clear(); });
}

// ---- What is asked for ----

async function carryOut(order: Order, e: Entity, c: Client) {
  if ("scene" in order) {
    const scene = await getScene(order.scene);
    if (!scene) throw new Error("The scene was deleted");
    const failed = await runScene(scene, `Scene: ${scene.name} by ${c.name}`, c.ip);
    if (failed.length) throw new Error(failed.join("; "));
  } else if ("flow" in order) {
    const flow = await getFlow(order.flow);
    if (!flow) throw new Error("The flow was deleted");
    // A flow can wait for hours: the button doesn't
    const { runFlow } = await import("@/lib/automations/engine");
    void runFlow(flow, startsOf(flow.graph), `Started by ${c.name}`).catch(err => console.error(`[flows] ${flow.name}: ${describeError(err)}`));
  } else if ("enable" in order) {
    await setFlowEnabled(order.enable, order.on);
    await (await import("@/lib/automations/engine")).reloadFlowsSurely();
    await inTurn(setHome);
  } else {
    const i = await getIntegration(e.device!.integrationId);
    if (!i) throw new Error(`${e.device!.name}: its integration was removed`);
    await controlDevice(i, { deviceId: e.device!.id, deviceName: e.device!.name, key: order.control.key, label: order.control.label, value: order.value, valueLabel: order.valueLabel }, c.name, c.ip);
  }
}

const idsIn = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []).map(x => String(x).trim()).filter(Boolean);

async function callService(m: Data, c: Client) {
  const domain = String(m.domain), service = String(m.service), { entity_id, ...data } = (m.service_data ?? {}) as Data;
  if (!SERVICES[domain]?.[service]) throw new Error(`Tiberius has no ${domain}.${service}`);
  let ids = [...new Set([...idsIn((m.target as Data | undefined)?.entity_id), ...idsIn(entity_id)])];
  if (!ids.length) throw new Error("Choose what it is for");
  await g.work;   // a change under way: "toggle" goes by how it is now
  // Just started: the devices come one integration after the other
  for (const until = Date.now() + BACK_WITHIN; ids.some(id => !g.now.has(id) && isGiven(id)) && Date.now() < until && c.ws.readyState === c.ws.OPEN;) await new Promise(r => setTimeout(r, 200));
  // A group is each of its lights; on or off for all of them, whatever each one is
  const all = ids.flatMap(id => {
    const e = g.now.get(id);
    if (e?.domain !== "group") return [{ id, service }];
    return idsIn(e.attributes.entity_id).filter(x => g.now.get(x)?.state !== "unavailable").map(x => ({ id: x, service: service === "toggle" ? e.state === "on" ? "turn_off" : "turn_on" : service }));
  });
  if (domain === "group") ids = [];
  const wrong = ids.find(id => domain !== "homeassistant" && !id.startsWith(`${domain}.`) && !id.startsWith("group."));
  if (wrong) throw new Error(`${domain}.${service} isn't for ${wrong}`);
  const failed = (await Promise.all(all.map(async x => {
    try {
      const e = g.now.get(x.id);
      if (!e) throw new Error(`${x.id} isn't in Tiberius`);
      if (e.state === "unavailable") throw new Error(`${e.name} is offline`);
      const make = e.can[x.service];
      if (!make) throw new Error(`${e.name} can't do ${x.service.replace(/_/g, " ")}`);
      for (const order of make(data)) await carryOut(order, e, c);
      return null;
    } catch (err) { return describeError(err); }
  }))).filter(x => x !== null);
  if (failed.length) throw new Error(failed.join("; "));
}

async function answer(m: Data, c: Client) {
  const id = m.id, done = (result: unknown = null) => send(c.ws, { id, type: "result", success: true, result });
  if (typeof id !== "number") return;
  switch (m.type) {
    case "ping": send(c.ws, { id, type: "pong" }); return;
    case "supported_features": case "subscribe_events": case "unsubscribe_events": if (m.type === "unsubscribe_events") c.entities.delete(Number(m.subscription)); done(); return;
    case "get_services": done(SERVICES); return;
    case "get_config": done({ location_name: "Tiberius", version: HOME_ASSISTANT, state: "RUNNING", components: Object.keys(SERVICES) }); return;
    case "get_states":
      await g.work;
      done([...g.now.values()].map(e => { const at = new Date(e.since * 1000).toISOString(); return { entity_id: e.id, state: e.state, attributes: said(e).a, last_changed: at, last_updated: at, context: { id: "tiberius", parent_id: null, user_id: null } }; }));
      return;
    case "subscribe_entities": {
      await g.work;
      const only = m.entity_ids ? new Set(idsIn(m.entity_ids)) : null;
      done();
      send(c.ws, { id, type: "event", event: { a: Object.fromEntries([...g.now].filter(([k]) => !only || only.has(k)).map(([k, e]) => [k, said(e)])) } });
      c.entities.set(id, only);
      return;
    }
    case "call_service":
      try { await callService(m, c); done({ context: { id: "tiberius", parent_id: null, user_id: null }, response: null }); }
      catch (err) {
        console.error(`[companion] ${c.name}: ${m.domain}.${m.service}: ${describeError(err)}`);
        send(c.ws, { id, type: "result", success: false, error: { code: "home_assistant_error", message: describeError(err) } });
      }
      return;
    default: send(c.ws, { id, type: "result", success: false, error: { code: "unknown_command", message: "Unknown command." } });
  }
}

// ---- The connection ----

const send = (ws: WebSocket, m: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const sockets = shared("companion sockets", () => new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 }));
const waiting = shared("companion waiting", () => new Set<WebSocket>());   // not signed in yet

export function accept(req: IncomingMessage, socket: Duplex, head: Buffer) {
  if (waiting.size >= MOST_WAITING) { socket.destroy(); return; }
  sockets.handleUpgrade(req, socket, head, ws => greet(ws, (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "")));
}

function greet(ws: WebSocket, ip: string) {
  let c: Client | null = null, asked = false;
  waiting.add(ws);
  const late = setTimeout(() => ws.terminate(), SIGN_IN_WITHIN);
  ws.on("error", () => ws.terminate());
  ws.on("pong", () => { if (c) c.alive = true; });
  ws.on("close", () => {
    clearTimeout(late);
    waiting.delete(ws);
    if (!c || !g.clients.delete(c)) return;
    if (!g.clients.size) end();
    void showStatus(c.integrationId);
  });
  ws.on("message", data => void (async () => {
    let read: unknown;
    try { read = JSON.parse(String(data)); } catch { ws.close(); return; }
    // Several at once (coalesce_messages)
    for (const m of (Array.isArray(read) ? read : [read]) as Data[]) {
      if (!m || typeof m !== "object") continue;
      if (c) { await answer(m, c); continue; }
      if (m.type !== "auth" || asked) { ws.close(); return; }
      asked = true;
      const token = typeof m.access_token === "string" ? m.access_token : "", hash = hashOf(token);
      const i = (await listIntegrations()).find(x => x.config.provider === "companion" && same(x.config.hash, hash));
      if (ws.readyState !== ws.OPEN) return;
      if (!i) {
        // A wall display brings the code answerDisplays() gave it: it is told nothing, as before there was this address
        if (!/^[0-9a-f]{32}$/.test(token)) { console.warn(`[companion] ${ip}: wrong access token`); send(ws, { type: "auth_invalid", message: "Invalid access token or password" }); }
        ws.close();
        return;
      }
      clearTimeout(late);
      waiting.delete(ws);
      c = { ws, integrationId: i.id, name: i.name, ip, entities: new Map(), alive: true };
      g.clients.add(c);
      begin();
      send(ws, { type: "auth_ok", ha_version: HOME_ASSISTANT });
      console.log(`[companion] ${i.name}: connected from ${ip}`);
      void showStatus(i.id);
    }
  })().catch(err => { console.error(`[companion] ${describeError(err)}`); ws.close(); }));
  send(ws, { type: "auth_required", ha_version: HOME_ASSISTANT });
}

// Its token was changed or it was removed: who came in with the old one is out
export function disconnect(integrationId: number) {
  for (const c of g.clients) if (c.integrationId === integrationId) c.ws.close();
}

// An integration was removed: a Companion loses its connection, any other its devices there
export async function forgetInCompanion(integrationId: number) {
  disconnect(integrationId);
  await inTurn(async () => {
    if (g.clients.size) await setDevices(integrationId, []);
    await forgetEntityIds(integrationId);
  });
}

// ---- Its page ----

type CompanionIntegration = Integration & { config: Extract<Integration["config"], { provider: "companion" }> };
export const isCompanion = (i: Integration): i is CompanionIntegration => i.config.provider === "companion";

export async function loadCompanion(i: Integration): Promise<IntegrationDevices> {
  const from = [...new Set([...g.clients].filter(c => c.integrationId === i.id).map(c => c.ip))];
  const status = from.length ? "connected" as const : "pending" as const, statusMessage = from.length ? `Connected from ${from.join(", ")}` : null;
  await setIntegrationStatus(i.id, status, statusMessage);
  return { integration: summarize({ ...i, status, statusMessage, checkedAt: new Date() }), devices: [] };
}

async function showStatus(integrationId: number) {
  try {
    const i = await getIntegration(integrationId);
    if (i) sendToSignedIn("devices", await loadCompanion(i));
  } catch (err) { console.error(`[companion] ${describeError(err)}`); }
}

// At the start none is connected yet: each comes back by itself within seconds
export async function startCompanion() {
  for (const i of await listIntegrations()) if (isCompanion(i)) await loadCompanion(i);
}
