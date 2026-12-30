import { describeError } from "@/lib/errors";
import { listShellyDevices, shellyAction } from "./shelly";
import { listTuyaDevices, searchingLocally, tuyaAction, withTuyaSpecification } from "./tuya";
import { listReolinkDevices, reolinkAction } from "./reolink";
import { frigateAction, listFrigateDevices } from "./frigate";
import { esphomeAction, listEsphome } from "./esphome";
import { listRtsp } from "./rtsp";
import { listRoborockDevices, roborockAction, roborockSearching } from "./roborock";
import { broadlinkAction, listBroadlinkDevices } from "./broadlink";
import { listSpotifyDevices, spotifyAction } from "./spotify";
import { homepodAction, listHomePods } from "./homepod";
import { listWeather } from "./weather";
import { listMatterDevices, matterAction } from "./matter";
import { listMqttDevices, mqttAction } from "./mqtt";
import { listUnifiDevices, unifiAction } from "./unifi";
import { isRest, listRest, restAction } from "./rest";
import { isSms, loadSms } from "./smsto";
import { isAiIntegration, isSignedIn, loadAi } from "./ai";
import { isEars, loadSpeech } from "./speech";
import { keepReports, reportOf } from "./coverage";
import { whileReading } from "./answers";
import { lastStates } from "./last-states";
import { arrived, devices as lastRead, heardAt, publish, toBeAsked } from "./hub";
import { countOf } from "./state";
import { logProblem } from "./log";
import { countLinks, saveLinkCounts } from "./links";
import { listIntegrations, setIntegrationStatus, summarize, type Integration } from "./store";
import { behindOf, isDeviceless, type Device, type IntegrationDevices } from "./types";
import { asCommand } from "./again";
import { shared } from "@/lib/shared";

// One entry point per job, whatever the platform

// What has no devices is never read by the hub: these are checked here. The AIs by themselves, as each starts its maker's
// program, which also renews a sign-in when it is time. Companion says itself when it is there
export async function checkServices(ais: boolean) {
  for (const i of await listIntegrations()) if (ais ? isAiIntegration(i) && isSignedIn(i.config) : isEars(i) || isSms(i)) await loadDevices(i);
}

// An integration that can't be checked yet (Shelly before its first sign-in) stays "Not connected", not "Error"
class NotConnected extends Error {}

async function devicesOf(i: Integration, search: boolean): Promise<Device[]> {
  const c = i.config;
  switch (c.provider) {
    case "shelly":
      if (c.method === "oauth" && !c.accessToken) throw new NotConnected("Not signed in to Shelly yet. Sign in to connect.");
      return listShellyDevices(i, search);
    case "spotify":
      if (!c.accessToken) throw new NotConnected("Not signed in to Spotify yet. Sign in to connect.");
      return listSpotifyDevices(i);
    case "tuya": return listTuyaDevices(i, search);
    case "roborock": return listRoborockDevices(i, search);
    // Local-only platforms: every device is reached on the local network
    case "reolink": return (await listReolinkDevices(i)).map(d => ({ ...d, via: "local" as const }));
    case "frigate": return (await listFrigateDevices(c)).map(d => ({ ...d, via: "local" as const }));
    case "rtsp": return listRtsp(i, c);
    case "esphome": return listEsphome(i, c);
    case "broadlink": return (await listBroadlinkDevices(c)).map(d => ({ ...d, via: "local" as const }));
    case "homepod": return listHomePods(i, search);
    case "matter": return listMatterDevices(i);
    case "mqtt": return listMqttDevices(i, c);
    case "unifi": return listUnifiDevices(i, c);
    case "weather": return listWeather(i, search);
    case "rest": return isRest(i) ? listRest(i) : [];
    case "anthropic": case "openai": case "deepseek": case "openai-voice": case "elevenlabs": case "companion": case "smsto": return [];   // loadAi, loadSpeech, loadCompanion, loadSms
  }
}

// Reads the devices and records the outcome as the integration's status; the hub gets every read. search: the integration's Check, which
// also reads the account's list of devices with their names now (Shelly, Tuya, Roborock: else every so often), and searches the local
// network for devices not found there yet (Roborock, HomePod; Tuya has its own Search for Devices button).
// tell: given each device as it answers
export async function loadDevices(i: Integration, search = false, tell?: (d: Device) => void): Promise<IntegrationDevices> {
  if (isAiIntegration(i)) return loadAi(i);
  if (isEars(i)) return loadSpeech(i);
  if (isSms(i)) return loadSms(i);
  if (i.config.provider === "companion") return (await import("@/lib/companion/server")).loadCompanion(i);
  const since = Date.now();
  try {
    const devices = keepReports(i.id, await whileReading(d => { const now = arrived(i.id, keepReports(i.id, [d])[0], since); tell?.(now); }, () => devicesOf(i, search)));
    const message = i.config.provider === "rest" ? `${i.config.requests.length || "No"} request${i.config.requests.length === 1 ? "" : "s"}${i.config.requests.length ? "" : " yet"}` : countOf(devices);
    const link = countLinks(i.id, devices);
    logProblem(`${i.id}`, "", null);
    await setIntegrationStatus(i.id, "connected", message);
    await saveLinkCounts(i.id, link.local, link.total).catch(err => console.error(`[integration:${i.config.provider}] ${i.name}: link not saved: ${describeError(err)}`));
    const searching = (i.config.provider === "tuya" && searchingLocally(i.id)) || (i.config.provider === "roborock" && roborockSearching(i.id));
    const result: IntegrationDevices = { integration: summarize({ ...i, status: "connected", statusMessage: message, checkedAt: new Date(), link }), devices, ...(searching ? { searching } : {}) };
    return publish(result, since);   // history, graphs, flows and open pages take it from the hub
  } catch (err) {
    const message = describeError(err);
    const status = err instanceof NotConnected ? "pending" : "error";
    logProblem(`${i.id}`, `[integration:${i.config.provider}] ${i.name}`, status === "error" ? message : null);
    await setIntegrationStatus(i.id, status, message);
    const result: IntegrationDevices = { integration: summarize({ ...i, status, statusMessage: message, checkedAt: new Date() }), devices: [], error: message };
    return publish(result, since);   // with the devices as they were last
  }
}

export const withDevices = async () => (await listIntegrations()).filter(i => !isDeviceless(i.config.provider));

// An integration's devices as last known, without asking them: as the hub has them, or as they were before a restart
export function knownDevices(i: Integration): IntegrationDevices {
  const now = lastRead(i.id), before = lastStates(i.id);
  if (now && (now.devices.length || !now.error || !before)) return { ...now, waiting: toBeAsked(i.id) };
  if (before) return { integration: now?.integration ?? summarize(i), devices: before.devices, waiting: before.devices.map(d => d.id), ...(now?.error ? { error: now.error } : {}) };
  return { integration: summarize(i), devices: [], unread: true };
}

// The devices asked for a page, each handed over as it answers. A page starts asking while it is still being made; what
// it asks for once it is open joins that
interface Reading { at: number; told: Map<string, Device>; tell: Set<(d: Device) => void>; done: Promise<IntegrationDevices> }
const readings = shared("devices read for pages", () => new Map<number, Reading>());
const JOIN = 1000, OPENED = 200;   // ms since it began. A page that opens asks anew: what changed since the one before must show
export async function readNow(i: Integration, tell: (d: Device) => void = () => {}, search = false, join = JOIN): Promise<IntegrationDevices> {
  let r = readings.get(i.id);
  if (!r || search || Date.now() - r.at > join) {
    const told = new Map<string, Device>(), all = new Set<(d: Device) => void>();
    r = { at: Date.now(), told, tell: all, done: loadDevices(i, search, d => { told.set(d.id, d); for (const t of all) t(d); }) };
    r.done.catch(() => {});
    readings.set(i.id, r);
  }
  for (const d of r.told.values()) tell(d);
  r.tell.add(tell);
  try {
    const read = await r.done, now = knownDevices(i);
    return { ...(now.unread ? read : now), waiting: undefined, searching: read.searching };
  } finally { r.tell.delete(tell); }
}

// Every device as last known, for a page that asks them itself once it is open
export const devicesAsKnown = async () => (await withDevices()).map(knownDevices);

// For a page that is being made: as last known, while they are asked for how they are now
export function openIntegration(i: Integration): IntegrationDevices {
  readNow(i, undefined, false, OPENED).catch(() => {});
  return knownDevices(i);
}

// Every device as last known (the hub is told of changes, or asks); an integration never read before is waited for, a moment
const PATIENCE = 4000;
export async function loadAllDevices(): Promise<IntegrationDevices[]> {
  return Promise.all((await withDevices()).map(i => {
    const known = knownDevices(i);
    if (!known.unread) return known;
    let timer: NodeJS.Timeout;
    const late = new Promise<IntegrationDevices>(done => { timer = setTimeout(() => done({ ...known, error: "Not answering yet" }), PATIENCE); });
    return Promise.race([readNow(i), late]).finally(() => clearTimeout(timer));
  }));
}

// One device's page, as last known, while it is asked how it is now
export function openDevice(i: Integration, deviceId: string) {
  readNow(i, undefined, false, OPENED).catch(() => {});
  const { integration, devices, error } = knownDevices(i), device = devices.find(d => d.id === deviceId);
  if (!device) return null;
  return { integration, device: { ...device, report: device.report ?? reportOf(i.id, deviceId) }, behind: devices.filter(d => d.through?.id === deviceId).map(behindOf), error, readAt: new Date(heardAt(i.id) ?? lastStates(i.id)?.at ?? Date.now()).toISOString() };
}

// And as it is now: once it has answered, whatever the integration's others do, with what only its page needs (Tuya: units,
// scales and option lists from its specification)
export async function loadDevice(i: Integration, deviceId: string) {
  const read = await new Promise<{ device: Device | null; error?: string }>((done, fail) => {
    readNow(i, d => { if (d.id === deviceId) done({ device: d }); }).then(g => done({ device: g.devices.find(d => d.id === deviceId) ?? null, error: g.error }), fail);
  });
  let { device } = read;
  const now = knownDevices(i);
  if (device && i.config.provider === "tuya" && device.online) {
    device = await withTuyaSpecification(i, device).catch(err => {
      console.error(`[integration:tuya] ${i.name} ${deviceId}: specification not read: ${describeError(err)}`);
      return device!;
    });
  }
  if (device) device = { ...device, report: device.report ?? reportOf(i.id, deviceId) };
  return { integration: now.integration, device, behind: now.devices.filter(d => d.through?.id === deviceId).map(behindOf), error: read.error };
}

export function runDeviceAction(i: Integration, deviceId: string, key: string, value: unknown) {
  readings.delete(i.id);   // what was read before it no longer counts
  return asCommand(`${i.id}:${deviceId}`, () => sendAction(i, deviceId, key, value));
}

async function sendAction(i: Integration, deviceId: string, key: string, value: unknown): Promise<unknown> {
  const c = i.config;
  switch (c.provider) {
    case "shelly": return shellyAction(i, deviceId, key, value);
    case "tuya": return tuyaAction(i, deviceId, key, value);
    case "roborock": return roborockAction(i, deviceId, key, value);
    case "broadlink": return broadlinkAction(c, deviceId, key, value);
    case "reolink": return reolinkAction(c, deviceId, key, value);
    case "frigate": return frigateAction(c, deviceId, key, value);
    case "spotify": return spotifyAction(i, deviceId, key, value);
    case "homepod": return homepodAction(i, deviceId, key, value);
    case "matter": return matterAction(i, deviceId, key, value);
    case "mqtt": return mqttAction(i, c, deviceId, key, value);
    case "unifi": return unifiAction(i, c, deviceId, key, value);
    case "esphome": return esphomeAction(i, c, deviceId, key, value);
    case "rest": return isRest(i) ? restAction(i, key) : undefined;
    case "rtsp": throw new Error("This camera has nothing to control");
    case "weather": throw new Error("The weather can't be controlled");
    case "anthropic": case "openai": case "deepseek": case "openai-voice": case "elevenlabs": case "companion": case "smsto": throw new Error("It has no devices");
  }
}
