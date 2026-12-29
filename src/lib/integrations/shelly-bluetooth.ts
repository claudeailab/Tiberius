import { shared } from "@/lib/shared";
import type { ShellyLink } from "./links";
import { shellyRpc } from "./shelly-added";

// The BLU sensors (doors, motion, temperature…) speak only Bluetooth. The Shelly cloud passes on what they say about ten
// seconds late, so the Shellys on the local network listen to them too, and tell it over the connection Tiberius has to
// each of them: a small script on them does that, or Home Assistant's own one while it runs (home-assistant-libs/aioshelly,
// ble/const.py). A sensor whose words are encrypted is only understood by the cloud, and stays there.
// What they say is BTHome (bthome.io/format), the cloud's status has it under its own names ("window:0": { open }).

type Status = Record<string, unknown>;
export interface Said { packet?: number; values: Record<string, Status>; presses: [event: string, idx: number][] }

const HOME_ASSISTANT = "aioshelly_ble_integration", OURS = "Tiberius Bluetooth", EVENT = "tiberius.ble";
const MOST = 32;                    // addresses in one script: it has little memory
const LATE = 30_000;                // for so long the cloud may still say what was before

const hex = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
export const addressesIn = (d: ShellyLink) => [...new Set([...d.macs ?? [], hex(d.id).slice(-12)].map(hex))].filter(a => a.length === 12);

// ── What a sensor says ──

const PRESSES: Record<number, string> = { 1: "single_push", 2: "double_push", 3: "triple_push", 4: "long_push" };
// How many bytes each kind of value has; a kind that isn't here ends the reading, as its length isn't known
const ONE = [0x00, 0x01, 0x09, 0x0f, 0x10, 0x11, ...Array.from({ length: 0x2f - 0x15 + 1 }, (_, n) => 0x15 + n), 0x3a, 0x46];
const TWO = [0x02, 0x03, 0x06, 0x07, 0x08, 0x0c, 0x0d, 0x0e, 0x12, 0x13, 0x14, 0x3c, 0x3d, 0x3f, 0x40, 0x41, 0x43, 0x44, 0x45, 0x47, 0x48, 0x49, 0x4a, 0x51, 0x52, 0xf0];
const THREE = [0x04, 0x05, 0x0a, 0x0b, 0x42, 0x4b, 0xf2], FOUR = [0x3e, 0x4c, 0x4d, 0x4e, 0x4f, 0x50, 0xf1];
const SIZES = new Map([ONE, TWO, THREE, FOUR].flatMap((list, n) => list.map((k): [number, number] => [k, n + 1])));

function valueOf(kind: number, b: Buffer): [part: string, value: Status] | null {
  switch (kind) {
    case 0x01: return ["devicepower", { battery: { percent: b[0] } }];
    case 0x05: return ["illuminance", { lux: Math.round(b.readUIntLE(0, 3) / 100) }];
    case 0x11: case 0x1a: case 0x2d: return ["window", { open: b[0] === 1 }];
    case 0x21: return ["motion", { motion: b[0] === 1 }];
    case 0x02: return ["temperature", { tC: b.readInt16LE() / 100 }];
    case 0x45: return ["temperature", { tC: b.readInt16LE() / 10 }];
    case 0x03: return ["humidity", { rh: b.readUInt16LE() / 100 }];
    case 0x2e: return ["humidity", { rh: b[0] }];
  }
  return null;
}

// An advertisement: parts of [length, type, …]; null when there is nothing of BTHome in it, or it is encrypted
export function readBthome(advert: Buffer): Said | null {
  for (let at = 0; at + 1 < advert.length && advert[at];) {
    const part = advert.subarray(at + 1, at + 1 + advert[at]);
    at += 1 + advert[at];
    if (part[0] !== 0x16 || part[1] !== 0xd2 || part[2] !== 0xfc || part.length < 4) continue;
    if (part[3] & 1 || part[3] >> 5 !== 2) return null;
    const said: Said = { values: {}, presses: [] }, count = new Map<string, number>();
    for (let n = 4; n < part.length;) {
      const kind = part[n], size = SIZES.get(kind), b = part.subarray(n + 1, n + 1 + (size ?? 0));
      if (!size || b.length < size) break;
      n += 1 + size;
      const next = (what: string) => { const c = count.get(what) ?? 0; count.set(what, c + 1); return c; };
      if (kind === 0x00) said.packet = b[0];
      else if (kind === 0x3a) { const idx = next("button"); if (PRESSES[b[0]]) said.presses.push([PRESSES[b[0]], idx]); }
      else { const v = valueOf(kind, b); if (v) said.values[`${v[0]}:${next(v[0])}`] = v[1]; }
    }
    return said;
  }
  return null;
}

// What the script on a Shelly told, ours or Home Assistant's
export function advertsIn(e: { event?: unknown; data?: unknown }): { addr: string; advert: Buffer }[] {
  const d = Array.isArray(e.data) ? e.data as unknown[] : [];
  const list = e.event === EVENT ? [d] : e.event !== "ble.scan_result" ? [] : d[0] === 2 && Array.isArray(d[1]) ? d[1] as unknown[] : d[0] === 1 ? [d.slice(1)] : [];
  return list.flatMap(x => {
    const [addr, , ...parts] = Array.isArray(x) ? x as unknown[] : [];
    return hex(addr).length === 12 ? [{ addr: hex(addr), advert: Buffer.concat(parts.filter(p => typeof p === "string").map(p => Buffer.from(p as string, "base64"))) }] : [];
  });
}

// ── What was heard, and what the cloud says about the same ──

const heard = shared("shelly bluetooth heard", () => new Map<string, { at: number; packet?: number; raw: string; by: string; values: Record<string, Status> }>());

// The same is said many times over, and several Shellys hear it: null when it is nothing new
export function hearSensor(id: string, by: string, advert: Buffer, now = Date.now()): Said | null {
  const said = readBthome(advert), was = heard.get(id), raw = advert.toString("base64");
  if (!said) return null;
  if (was && now - was.at < 10_000) {
    const ahead = said.packet === undefined || was.packet === undefined ? undefined : (said.packet - was.packet + 256) % 256;
    if (ahead === undefined ? was.raw === raw : ahead === 0 || ahead > 128) return null;
  } else if (was?.raw === raw) return null;
  heard.set(id, { at: now, packet: said.packet, raw, by, values: { ...(was && now - was.at < LATE ? was.values : {}), ...said.values } });
  return said;
}

// Only what the device has in the cloud's status is changed, under the names it has there
export function withValues<S extends Status>(status: S, values: Record<string, Status>): S {
  const out: Status = { ...status };
  for (const [part, value] of Object.entries(values)) {
    const was = out[part];
    if (was && typeof was === "object") out[part] = { ...was, ...value };
  }
  return out as S;
}
export function withHeard<S extends Status>(id: string, status: S, now = Date.now()): S {
  const h = heard.get(id);
  return h && now - h.at < LATE ? withValues(status, h.values) : status;
}
export const heardDirectly = (id: string) => heard.get(id)?.by;
export const SETTLED = LATE + 1000;

// ── The script on each Shelly ──

export const scriptFor = (addresses: string[]) => `// Installed by Tiberius: tells it at once what the Shelly BLU sensors near this device say
let near = ${JSON.stringify(Object.fromEntries([...addresses].sort().slice(0, MOST).map(a => [a.match(/../g)!.join(":"), true])))};
let last = {};
function heard(ev, res) {
  if (ev !== BLE.Scanner.SCAN_RESULT || !res || near[res.addr] !== true || last[res.addr] === res.advData) return;
  last[res.addr] = res.advData;
  Shelly.emitEvent("${EVENT}", [res.addr, res.rssi, btoa(res.advData)]);
}
function listen() {
  let s = BLE.Scanner;
  if (!s.isRunning()) {
    if (typeof s.start === "function") s.start({ duration_ms: -1, active: false });
    else s.Start({ duration_ms: -1, active: false });
  }
  if (typeof s.subscribe === "function") s.subscribe(heard);
  else s.Subscribe(heard);
}
listen();
Timer.set(60000, true, function () { if (!BLE.Scanner.isRunning()) listen(); });
`;

type Script = { id: number; name: string; running?: boolean };
const scriptsOn = async (ip: string) => (await shellyRpc<{ scripts?: Script[] }>(ip, "Script.List", {})).scripts ?? [];

async function dropFrom(ip: string, s: Script) {
  if (s.running) await shellyRpc(ip, "Script.Stop", { id: s.id }).catch(() => {});
  await shellyRpc(ip, "Script.Delete", { id: s.id });
}

const codeOn = async (ip: string, id: number) => {
  let code = "";
  for (let left = 1; left > 0;) {
    const r = await shellyRpc<{ data?: string; left?: number }>(ip, "Script.GetCode", { id, offset: Buffer.byteLength(code) });
    if (!r.data) break;
    code += r.data; left = r.left ?? 0;
  }
  return code;
};

// One at a time for each Shelly. No addresses: nothing to listen for, so ours goes
const turns = shared("shelly bluetooth scripts", () => new Map<string, Promise<unknown>>());
export function listenOn(ip: string, addresses: string[]): Promise<void> {
  const turn = (turns.get(ip) ?? Promise.resolve()).then(() => place(ip, addresses)).catch(() => {});   // no scripts on this model, or it is away: the cloud still tells
  turns.set(ip, turn);
  turn.finally(() => { if (turns.get(ip) === turn) turns.delete(ip); });
  return turn;
}
async function place(ip: string, addresses: string[]) {
  const scripts = await scriptsOn(ip), ours = scripts.find(s => s.name === OURS);
  if (!addresses.length || scripts.some(s => s.name === HOME_ASSISTANT && s.running)) { if (ours) await dropFrom(ip, ours); return; }
  if (!(await shellyRpc<{ enable?: boolean }>(ip, "BLE.GetConfig", {})).enable) return;   // Bluetooth was turned off on it
  const code = scriptFor(addresses);
  const id = ours?.id ?? (await shellyRpc<{ id: number }>(ip, "Script.Create", { name: OURS })).id;
  if (ours && await codeOn(ip, id).catch(() => "") === code) {
    // Another script may have stopped the listening, which ends it for all of them
    if (ours.running) { await shellyRpc(ip, "Script.Eval", { id, code: "listen()" }); return; }
  } else {
    try {
      if (ours?.running) await shellyRpc(ip, "Script.Stop", { id });
      for (let at = 0; at < code.length; at += 1024) await shellyRpc(ip, "Script.PutCode", { id, code: code.slice(at, at + 1024), append: at > 0 });
      await shellyRpc(ip, "Script.SetConfig", { id, config: { enable: true } });
    } catch (err) { await dropFrom(ip, { id, name: OURS }).catch(() => {}); throw err; }
  }
  // Only a few scripts run at once: where the owner's own ones take them all, nothing of ours is left
  try { await shellyRpc(ip, "Script.Start", { id }); }
  catch (err) { await dropFrom(ip, { id, name: OURS }).catch(() => {}); throw err; }
}

// The integration was deleted
export const stopListening = (links: ShellyLink[]) =>
  Promise.all(links.filter(d => d.ip && d.gen && d.gen !== "G1").map(d => listenOn(d.ip!, [])));
