import { PATIENCE } from "@/lib/integrations/types";
import { answered } from "./answers";
import net from "net";
import { DEFAULT_DATETIME, type DateTimePrefs } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { satellite } from "@/lib/voice/satellite";
import { changeEsphome } from "./cameras";
import { findEars, thinker } from "./speech";
import { LISTED, MOMENT, STATE_PART, UNUSED, entityId, entityOf, esphomeDevice, type Entity, type State } from "./esphome-entities";
import { HOSTNAME, PARTS, follow, giveName } from "./esphome-name";
import { Message, Wire, WrongKey, encode, keyOf, type Fields } from "./esphome-wire";
import type { PushEmit } from "./hub";
import { logProblem } from "./log";
import type { EsphomeConfig, EsphomeDevice, Integration } from "./store";
import { mediaKey } from "./media";
import type { Device } from "./types";

// Devices with ESPHome, each by its address: one connection to each, kept open, over which it tells every change and takes
// what is set. One with a microphone and a wake word is a voice for Tiberius too (lib/voice/satellite.ts)

export const PORT = 6053;
const PING = 15_000, SILENT = 50_000;                    // a device cut from power never says goodbye
const CONNECT = 6_000, SETTLE = 12_000;                  // to be there, and to have said all it has
const RENAMED = 10 * 60_000, STEADY = 8_000;            // a new name is everywhere by then; and how long it is back before it starts again
const AWAY = 10_000;                                     // back within this: it was never offline
const MIC = 1, PLAYS = 2, OVER_API = 4, ANNOUNCES = 16;                  // what its voice part can do, as bits

interface Link {
  key: string; device: EsphomeDevice; socket: net.Socket | null; wire: Wire; closed: boolean;
  ready: boolean; lost: number; problem: string | null; tries: number; heardAt: number;
  info: Message | null; room: Message | null; entities: Entity[]; coming: Entity[]; unused: { what: string; why: string }[]; states: Map<string, State>;
  wake: { words: { id: string; name: string }[]; active: string[] };
  voice: ReturnType<typeof satellite> | null; voiceProblem: string | null; answered: string | null;
  settled: Promise<void>; settle: () => void;            // connected and read, or known not to be there
  asked?: { volume: number; at: number; said?: number };   // the volume it was last set to here, and what it answered
  timers: Set<NodeJS.Timeout>; retry?: NodeJS.Timeout; soon?: NodeJS.Timeout;
}
const links = shared("esphome links", () => new Map<string, Link>());                  // "integration:device"
const listeners = shared("esphome listeners", () => new Map<number, PushEmit>());
const hearing = shared("esphome hearing", (): { who: string | null; patience: number } => ({ who: null, patience: 0 }));   // the AI that answers, with its model, as of the last read; null: ears or an AI are missing. patience: seconds, 0 before the first read

const renaming = shared("esphome renaming", () => new Map<string, { from: string; to: string; until: number; restarts: boolean }>());   // devices on their way to a new network name

const clock = shared("esphome clock", (): { prefs: DateTimePrefs } => ({ prefs: DEFAULT_DATETIME }));   // how dates are shown, as of the last read

const nameOf = (l: Link) => l.info?.text(2) ?? "";
const flagsOf = (l: Link) => l.info?.num(17) ?? 0;
export function hostOf(text: string): { host: string; port: number } {
  const [host, port] = text.split(":");
  return { host, port: Number(port) || PORT };
}

function reasonOf(err: NodeJS.ErrnoException, host: string): string {
  const { port } = hostOf(host);
  if (err.code === "ECONNREFUSED") return `Nothing answers as ESPHome there (port ${port})`;
  if (err.code === "ENOTFOUND" || err.code === "EAI_AGAIN") return "This address isn't known on the network";
  if (err.code === "EHOSTUNREACH" || err.code === "ENETUNREACH" || err.code === "ETIMEDOUT") return "The device doesn't answer at this address";
  return err.code === "ECONNRESET" || err.code === "EPIPE" ? "The device closed the connection" : describeError(err);
}

function send(l: Link, type: number, body: Fields = {}) {
  if (l.socket && l.wire.ready) l.socket.write(l.wire.pack(type, encode(body)));
}

function every(l: Link, ms: number, job: () => void) { const t = setInterval(job, ms); t.unref(); l.timers.add(t); }
function after(l: Link, ms: number, job: () => void) { const t = setTimeout(() => { l.timers.delete(t); job(); }, ms); t.unref(); l.timers.add(t); return t; }

// ---- The connection ----

function open(l: Link) {
  if (l.closed) return;
  const { host, port } = hostOf(l.device.host), socket = net.connect({ host, port });
  l.socket = socket;
  l.wire = new Wire(l.device.key ? keyOf(l.device.key) : null);
  const began = l.heardAt = Date.now();
  let failure: string | null = null, wrong = false;
  const end = (why: string) => { failure ??= why; socket.destroy(); };
  const slow = after(l, CONNECT, () => { if (socket.connecting) end("The device doesn't answer at this address"); });
  after(l, SETTLE, () => { if (l.socket === socket && !l.ready) end("The device answers, but doesn't say what it has"); });
  socket.setNoDelay(true);
  socket.on("connect", () => {
    clearTimeout(slow);
    socket.write(l.wire.first());
    if (l.wire.ready) greet(l);
    every(l, PING, () => { if (Date.now() - l.heardAt > SILENT) end("The device stopped answering"); else send(l, 7); });
  });
  socket.on("data", data => {
    l.heardAt = Date.now();
    try {
      const before = l.wire.ready, all = l.wire.take(data);
      if (!before && l.wire.ready) greet(l);
      for (const { type, body } of all) take(l, type, new Message(body), end);
    } catch (err) { wrong = err instanceof WrongKey; end(describeError(err)); }
  });
  socket.on("error", (err: NodeJS.ErrnoException) => { failure ??= reasonOf(err, l.device.host); });
  socket.on("close", () => {
    if (l.socket !== socket) return;
    for (const t of l.timers) clearTimeout(t);
    l.timers.clear();
    l.socket = null;
    l.voice?.stop();
    l.voice = null;
    if (l.ready) l.lost = Date.now();
    l.ready = false;
    joined.delete(l);
    if (l.closed) return;
    // Closed before a word: what a device without encryption does with an encrypted hello
    const mute = !l.wire.ready && !!l.device.key && !socket.connecting && l.heardAt === began;
    l.problem = mute && (!failure || /closed the connection/.test(failure)) ? "The device closed the connection. If it has no encryption, add it without a key" : failure ?? "The device closed the connection";
    l.settle();
    l.retry = setTimeout(() => open(l), wrong ? 60_000 : Math.min(30_000, 1000 * 2 ** l.tries++));
    l.retry.unref();
    // Said once it is clear that it doesn't come right back
    setTimeout(() => tell(l), l.lost ? Math.max(0, l.lost + AWAY + 100 - Date.now()) : 0).unref();
  });
}

function greet(l: Link) {
  send(l, 1, { 1: "Tiberius", 2: 1, 3: 14 });
  send(l, 3);                                            // older devices wait for a login, also without a password
  send(l, 9);
}

function close(key: string) {
  const l = links.get(key);
  if (!l) return;
  links.delete(key);
  l.closed = true;
  clearTimeout(l.retry);
  clearTimeout(l.soon);
  for (const t of l.timers) clearTimeout(t);
  l.voice?.stop();
  send(l, 5);
  l.socket?.end();
  setTimeout(() => l.socket?.destroy(), 500).unref();
  l.settle();
}

// ---- What it says ----

function take(l: Link, type: number, m: Message, end: (why: string) => void) {
  const listed = LISTED[type];
  if (type === 97 && m.text(1) === ROOM.server) l.room = m;
  if (listed) { l.coming.push(entityOf(listed, m)); return; }
  if (STATE_PART[type]) {
    const id = entityId(type, m.num(STATE_PART[type]), m.num(1));
    l.states.set(id, { message: m, at: Date.now() });
    if (type === 108) after(l, MOMENT + 100, () => tell(l));                           // and "Not pressed" again
    if (l.ready) tell(l);
    return;
  }
  if (UNUSED[type]) { const { what, name, why } = UNUSED[type]; l.unused.push({ what: `${what}: ${m.text(name) || "no name"}`, why }); return; }
  switch (type) {
    case 2: if (m.num(1) > 1) end("This device's ESPHome is newer than Tiberius knows"); return;
    case 4: if (m.bool(1)) end("This device has an old ESPHome password. Give it an encryption key instead"); return;
    case 5: send(l, 6); end("The device closed the connection"); return;
    case 7: send(l, 8); return;
    case 10: l.info = m; l.room = null; l.coming = []; l.unused = []; send(l, 11); return;
    case 19: {
      l.entities = l.coming;
      send(l, 20);
      if (flagsOf(l) & MIC && flagsOf(l) & OVER_API) { l.voice = voiceOf(l); send(l, 89, { 1: true, 2: 1 }); send(l, 121); }
      l.ready = true;
      l.tries = 0;
      l.problem = null;
      after(l, 500, () => { l.settle(); patient(l); tell(l); });     // its states come right behind
      renamed(l);
      return;
    }
    case 36: send(l, 37, { 1: { fixed: Math.floor(Date.now() / 1000) } }); return;
    case 90: if (!l.voice) return; if (m.bool(1)) { send(l, 91, { 1: 0 }); l.voice.start(m.text(5)); } else l.voice.stop(); return;
    case 106: l.voice?.audio(m.bytes(1), m.bool(2)); return;
    case 122: l.wake = { words: m.messages(1).map(w => ({ id: w.text(1), name: w.text(2) })), active: m.texts(2) }; if (l.ready) tell(l); return;
  }
}

// ---- Its name on the network ----

const partOf = (l: Link, what: keyof typeof PARTS) => l.entities.find(e => (PARTS[what] as readonly string[]).some(n => n === e.about.text(1) || n === e.about.text(3)));
const pressPart = (l: Link, what: keyof typeof PARTS) => { const e = partOf(l, what); if (e) send(l, 62, { 1: { fixed: e.about.num(2) } }); return !!e; };

// Its software is back with the new name. The router hears of it when the whole device starts again; then an address that
// was the old name follows
function renamed(l: Link) {
  const r = renaming.get(l.key);
  if (!r) return;
  if (Date.now() > r.until) { renaming.delete(l.key); return; }
  if (nameOf(l) !== r.to) return;
  if (!r.restarts) { r.restarts = true; after(l, STEADY, () => { if (!pressPart(l, "reboot")) settled(l, r); }); return; }
  settled(l, r);
}
function settled(l: Link, { from, to }: { from: string; to: string }) {
  renaming.delete(l.key);
  tell(l);
  const host = follow(l.device.host, from, to), id = Number(l.key.split(":")[0]);
  if (host !== l.device.host) changeEsphome(id, l.device.id, was => ({ ...was, host })).then(async () => (await import("./hub")).restart(id)).catch(err => console.error(`[esphome] ${l.device.name}: ${describeError(err)}`));
}

// Its network name, and whether it can be changed from here
export function hostnameOf(integrationId: number, deviceId: string): { hostname: string; canRename: boolean } {
  const l = links.get(`${integrationId}:${deviceId}`);
  return { hostname: l ? nameOf(l) : "", canRename: !!l?.ready && !!l.device.key && !!partOf(l, "page") && !!partOf(l, "letIn") };
}

// Answers what is wrong with it. The device then starts again twice, which takes a few minutes
export async function renameEsphome(integrationId: number, deviceId: string, to: string): Promise<string | null> {
  const l = links.get(`${integrationId}:${deviceId}`), page = l && partOf(l, "page");
  if (!l || !page || !hostnameOf(integrationId, deviceId).canRename) return "This device's network name can't be changed from here now";
  if (!HOSTNAME.test(to)) return "A network name has up to 31 small letters, digits and dashes, and begins and ends with a letter or digit";
  if (renaming.has(l.key)) return "It is restarting with its new name. Wait a few minutes";
  const from = nameOf(l), address = l.socket?.remoteAddress?.replace(/^::ffff:/, "") ?? hostOf(l.device.host).host;
  if (from === to) return null;
  renaming.set(l.key, { from, to, until: Date.now() + RENAMED, restarts: false });
  try {
    await giveName(`http://${address.includes(":") ? `[${address}]` : address}:${l.info?.num(10) || 8181}`, to, open => send(l, 33, { 1: { fixed: page.about.num(2) }, 2: open }), () => pressPart(l, "letIn"));
    setTimeout(() => { renaming.delete(l.key); }, RENAMED).unref();
    tell(l);
    return null;
  } catch (err) { renaming.delete(l.key); return describeError(err); }
}

// A conversation may listen for minutes, but an Echo Dot (TECHO5) stops after 15 s and makes a sound each time it goes on.
// When it is to be longer, it listens as long as it can and goes on without a sound, unless somebody chose otherwise there.
// Put back when that is over
const OWN = { limit: 15, tone: "Default" }, LONG = { limit: 60, tone: "None" };
const listens = (l: Link) => l.entities.filter(e => /^max_listen_\d+$/.test(e.about.text(1)));
function patient(l: Link) {
  if (!hearing.patience) return;
  const long = !!l.device.talks && hearing.patience > OWN.limit, [from, to] = long ? [OWN, LONG] : [LONG, OWN];
  for (const e of listens(l)) {
    const tone = l.entities.find(x => x.about.text(1) === e.about.text(1).replace("max_listen", "follow_up_tone"));
    const limitIs = l.states.get(e.id)?.message.float(2) === from.limit, toneIs = !!tone && l.states.get(tone.id)?.message.text(2) === from.tone;
    if (!long && !(limitIs && toneIs)) continue;           // not what was set here
    if (limitIs) send(l, 51, { 1: { fixed: e.about.num(2) }, 2: { float: to.limit }, 3: e.about.num(14) || undefined });
    if (tone && toneIs) send(l, 54, { 1: { fixed: tone.about.num(2) }, 2: to.tone, 3: tone.about.num(9) || undefined });
  }
}

// The address this device reached: Tiberius's own on its network
const reached = (l: Link) => { const a = (l.socket?.localAddress ?? "").replace(/^::ffff:/, ""); return `http://${a.includes(":") ? `[${a}]` : a}:${process.env.PORT || 3000}`; };

// The speakers that can say something nobody asked for just now. url: where the sound is, at Tiberius's address as this one knows it
export const esphomeSpeakers = () => [...links.values()].filter(l => flagsOf(l) & ANNOUNCES).map(l => ({ id: l.key, name: l.device.name }));
export function esphomeSays(ref: string, text: string, url: (address: string) => string) {
  const l = links.get(ref);
  if (!l?.ready) throw new Error(`${l?.device.name ?? "a speaker"} isn't there now`);
  if (!(flagsOf(l) & ANNOUNCES)) throw new Error(`${l.device.name} can't speak by itself`);
  send(l, 119, { 1: url(reached(l)), 2: text, 4: false });
}

function voiceOf(l: Link) {
  const step = (event: number, data: Record<string, string> = {}) => send(l, 92, { 1: event, 2: Object.entries(data).map(([k, v]) => ({ 1: k, 2: v })) });
  return satellite({
    id: l.key, name: l.device.name, step,
    stream: flagsOf(l) & PLAYS ? pcm => send(l, 106, { 1: pcm }) : null,
    address: () => reached(l),
    announce: flagsOf(l) & ANNOUNCES ? (url, text, listen) => send(l, 119, { 1: url, 2: text, 4: listen }) : null,
    limit: () => Math.min(...listens(l).map(e => l.states.get(e.id)?.message.float(2) || 15)) * 1000,
    patience: () => (hearing.patience || PATIENCE) * 1000,
    talks: () => !!l.device.talks,
    told: (problem, by) => { l.voiceProblem = problem; if (by) { hearing.who = by.who; l.answered = `${by.who}, in\u00a0${by.seconds.toFixed(1)}\u00a0s`; } tell(l); },
  });
}

// ---- Playing the same as a HomePod (together.ts) ----

// A device with TECHO5 can be told where to get the sound (its Snapcast part). Sendspin uses the same way to its speaker, so
// that is off meanwhile
const ROOM = { on: "snapcast", server: "snapcast_server", other: "sendspin" };
const named = (l: Link, id: string) => l.entities.find(e => e.about.text(1) === id);
const isOn = (l: Link, id: string) => { const e = named(l, id); return !!e && !!l.states.get(e.id)?.message.bool(2); };
const turn = (l: Link, id: string, on: boolean) => { const e = named(l, id); if (e && isOn(l, id) !== on) send(l, 33, { 1: { fixed: e.about.num(2) }, 2: on, 3: e.about.num(10) || undefined }); };
const addressOf = (a?: string) => (a ?? "").replace(/^::ffff:/, "");
const joiners = (ref: string) => { const l = links.get(ref); return l?.ready && l.room && named(l, ROOM.on) ? l : null; };

export interface Joiner { ref: string; name: string; there: boolean; volume: number | null; ip: string }
export function esphomeJoiners(): Joiner[] {
  return [...links.values()].filter(l => l.room && named(l, ROOM.on)).map(l => ({ ref: l.key, name: l.device.name, there: l.ready, volume: deviceOf(l).device.media?.volume ?? null, ip: addressOf(l.socket?.remoteAddress) }));
}
// Told when one of them says something new, such as its volume turned with its own buttons
const news = shared("esphome-joiners", () => new Set<() => void>());
export function onJoiners(fn: () => void) { news.add(fn); return () => { news.delete(fn); }; }
// It plays what comes from Tiberius at this port. Answers whether its Sendspin was on; null: it isn't there now
export function joinRoom(ref: string, port: number): { sendspin: boolean } | null {
  const l = joiners(ref);
  if (!l) return null;
  const here = addressOf(l.socket?.localAddress), server = `${here.includes(":") ? `[${here}]` : here}:${port}`, was = { sendspin: isOn(l, ROOM.other) };
  turn(l, ROOM.other, false);
  // It keeps the address: told once for each connection, in case it has another one
  if (joined.get(l) !== server) { joined.set(l, server); send(l, 99, { 1: { fixed: l.room!.num(2) }, 2: server, 3: l.room!.num(12) || undefined }); }
  turn(l, ROOM.on, true);
  return was;
}
const joined = new WeakMap<Link, string>();
export function leaveRoom(ref: string, was: { sendspin: boolean }): boolean {
  const l = joiners(ref);
  if (!l) return false;
  joined.delete(l);
  turn(l, ROOM.on, false);
  if (was.sendspin) turn(l, ROOM.other, true);
  return true;
}

// Its state to the hub: at most four times a second
function tell(l: Link) {
  if (l.closed || l.soon) return;
  l.soon = setTimeout(() => {
    l.soon = undefined;
    const id = Number(l.key.split(":")[0]), emit = listeners.get(id);
    if (l.closed || !emit) return;
    emit.devices([deviceOf(l).device]);
    emit.covers(coveredOf(id));
    if (l.room) for (const fn of news) fn();
  }, 250);
  l.soon.unref();
}
// One that is away is watched too: it is connected to again by itself, and that is told
const coveredOf = (integrationId: number) => [...links.values()].filter(l => l.key.startsWith(`${integrationId}:`)).map(l => l.device.id);

// A speaker with 30 steps answers 10 % to 9 %. That is the 9 it was set to, and is shown so, until its volume changes again
const STEP = 2, ANSWERS = 3000;
function asAsked(l: Link, built: ReturnType<typeof esphomeDevice>) {
  const { asked } = l, { media } = built, said = media?.volume;
  if (!asked || said === undefined) return media;
  const sent = asked.volume && Math.max(asked.volume, built.least ?? 0);   // 1 % is its first step, 3 %
  const near = Math.abs(said - sent) <= STEP && (said > 0 || asked.volume === 0), early = Date.now() - asked.at < ANSWERS;
  if (said !== asked.said && !(near && (early || asked.said === undefined))) { if (!early) l.asked = undefined; return media; }
  asked.said = said;
  built.controls = built.controls.map(c => c.type === "number" && c.key === mediaKey("volume") ? { ...c, value: asked.volume } : c);
  return { ...media!, volume: asked.volume };
}

function deviceOf(l: Link) {
  const i = l.info, online = l.ready || (l.lost > 0 && Date.now() - l.lost < AWAY);
  const hears = !!(flagsOf(l) & MIC), over = !!(flagsOf(l) & OVER_API);
  const built = esphomeDevice({ name: i?.text(13) || i?.text(2) || l.device.name, parts: new Map(i?.messages(20).map(p => [p.num(1), p.text(2)])), voice: hears, prefs: clock.prefs }, l.entities, l.states);
  built.media = asAsked(l, built);
  const active = l.wake.words.find(w => w.id === l.wake.active[0]);
  if (hears && l.wake.words.length > 1) {
    built.controls.push({ type: "select", key: "wake", label: "Wake word", value: active?.id ?? "", options: l.wake.words.map(w => ({ value: w.id, label: w.name })) });
  }
  if (hears && over) built.controls.push({ type: "switch", key: "talks", label: "Conversation", on: !!l.device.talks });
  const voice = !hears ? "" : !over ? "Its software is too old to talk to Tiberius" : !hearing.who ? "Needs OpenAI Voice or ElevenLabs, and an AI, in Integrations" : l.voiceProblem ? `The last question failed: ${l.voiceProblem}` : active ? `Ready: say “${active.name}”${l.device.talks ? ", then keep talking" : ""}` : "Ready";
  const details = [["Address", l.device.host], ["Maker", i?.text(12)], ["Model", i?.text(6)], ["Software", [i?.text(8), i?.text(9)].filter(Boolean).join(" ")], ["ESPHome", i?.text(4)], ["Network name", nameOf(l) && `${nameOf(l)}${renaming.has(l.key) ? " (restarting…)" : ""}`], ["MAC address", i?.text(3)], ["Sleeps", i?.bool(7) ? "Between readings, so it is often offline" : ""],
    ["Voice", voice], ["Who thinks", hears && over ? hearing.who : ""], ["Last answer", l.answered], ["Connection", l.problem && !l.ready ? l.problem : i ? `ESPHome, ${l.device.key ? "encrypted" : "not encrypted"}` : ""]] as const;
  const device: Device = {
    id: l.device.id, name: l.device.name, ...(i?.text(6) ? { model: i.text(6) } : {}), kind: built.kind, online, ip: hostOf(l.device.host).host, via: "local",
    controls: built.controls, readings: built.readings, ...(built.media ? { media: built.media } : {}), ...(built.power !== undefined ? { power: built.power } : {}), ...(built.energy !== undefined ? { energy: built.energy } : {}),
    details: details.flatMap(([label, value]) => value ? [{ label, value }] : []),
    report: {
      more: [...built.more, ...(i?.text(16) ? [{ label: "Suggested area", value: i.text(16) }] : [])],
      missed: [...built.missed, ...l.unused],
    },
  };
  return { device, sends: built.sends };
}

// ---- The integration ----

const same = (a: EsphomeDevice, b: EsphomeDevice) => a.host === b.host && a.key === b.key;

// One connection for each device there is, none for what is gone
function connect(i: Integration, c: EsphomeConfig) {
  const wanted = new Map(c.devices.map(d => [`${i.id}:${d.id}`, d]));
  for (const [key, l] of links) if (key.startsWith(`${i.id}:`) && !(wanted.has(key) && same(wanted.get(key)!, l.device))) close(key);
  for (const [key, device] of wanted) {
    const has = links.get(key);
    if (has) { has.device = device; continue; }
    let settle = () => {};
    const settled = new Promise<void>(done => { settle = done; });
    const l: Link = {
      key, device, socket: null, wire: new Wire(null), closed: false, ready: false, lost: 0, problem: null, tries: 0, heardAt: 0, info: null, room: null, entities: [], coming: [], unused: [], states: new Map(),
      wake: { words: [], active: [] }, voice: null, voiceProblem: null, answered: null, settled, settle, timers: new Set(),
    };
    links.set(key, l);
    open(l);
  }
  return c.devices.map(d => links.get(`${i.id}:${d.id}`)!);
}

// What the speakers go by, also right after somebody chose otherwise
export async function readHearing() {
  const ears = await findEars().catch(() => null);
  hearing.who = ears && await thinker(ears).then(t => t?.label ?? null, () => null);
  hearing.patience = ears?.config.patience ?? PATIENCE;
  for (const l of links.values()) if (l.ready) patient(l);
}

export async function listEsphome(i: Integration, c: EsphomeConfig): Promise<Device[]> {
  const mine = connect(i, c);
  clock.prefs = await getDateTimePrefs().catch(() => clock.prefs);
  await readHearing();
  await Promise.all(mine.map(l => l.settled.then(() => { if (l.ready) answered(deviceOf(l).device); })));
  return mine.map(l => {
    logProblem(`${l.key}:there`, `[integration:esphome] ${l.device.name}`, l.ready ? null : l.problem);
    return deviceOf(l).device;
  });
}

export function watchEsphome(i: Integration, c: EsphomeConfig, emit: PushEmit) {
  listeners.set(i.id, emit);
  connect(i, c);
  emit.covers(coveredOf(i.id));
  return () => { if (listeners.get(i.id) === emit) listeners.delete(i.id); forgetEsphome(i.id); };
}

export function forgetEsphome(id: number) { for (const key of [...links.keys()]) if (key.startsWith(`${id}:`)) close(key); }

// Why a device isn't there now
export const esphomeProblem = (integrationId: number, deviceId: string) => { const l = links.get(`${integrationId}:${deviceId}`); return l && !l.ready ? l.problem ?? "The device doesn't answer" : undefined; };

export async function esphomeAction(i: Integration, c: EsphomeConfig, deviceId: string, key: string, value: unknown) {
  const l = connect(i, c).find(x => x.device.id === deviceId);
  if (!l) throw new Error("This device was removed");
  await l.settled;
  if (!l.ready) throw new Error(l.problem ?? "The device doesn't answer");
  if (key === "wake") {
    if (!l.wake.words.some(w => w.id === value)) throw new Error("Unsupported action");
    l.wake.active = [String(value), ...l.wake.active.slice(1).filter(w => w !== value)];
    send(l, 123, { 1: l.wake.active });
    return tell(l);
  }
  if (key === "talks") {
    if (typeof value !== "boolean" || !l.voice) throw new Error("Unsupported action");
    await changeEsphome(i.id, deviceId, was => ({ ...was, talks: value }));
    l.device = { ...l.device, talks: value };
    patient(l);
    return tell(l);
  }
  const make = deviceOf(l).sends.get(key);
  if (!make) throw new Error("Unsupported action");
  const { type, body } = make(value);
  if (key === mediaKey("volume")) {
    l.asked = { volume: Math.round(Number(value)), at: Date.now() };
    // Its step is the same: it has nothing to say, but what it was set to is new
    if (deviceOf(l).device.media?.volume === l.asked.volume) tell(l);
  }
  send(l, type, body);
}
