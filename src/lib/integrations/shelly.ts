import { answered } from "./answers";
import { shared } from "@/lib/shared";
import { getIntegration, updateIntegration, type Integration, type ShellyConfig } from "./store";
import { isBluetooth, shellyModel } from "./shelly-models";
import {
  ADDED_KEY, NOT_PRESSED, PRESS_WORDS, addedAction, addedDevices, addedTo, addressesOf, bleEvent, clock, heardRow, isBleButton, knownTo, namesIn, press, severalButtons, pressedAddresses, pressedAt, problem, problemsOf, readAdded, versionIn, virtualsOf, withoutAdded,
  changeAir, type AirChange, type ShellyAdded, type ShellyKnown,
} from "./shelly-added";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { DISPLAY_KEY, displayAction, displayButton, displayControls, displayOf, displayPicture, isDisplay, readDisplay, showDisplay, touchDisplay, touching, type Touch } from "./shelly-display";
import { SETTLED, addressesIn, advertsIn, hearSensor, heardDirectly, listenOn, withHeard, withValues } from "./shelly-bluetooth";
import { expectChange } from "./history";
import { lastFromCloud, subscribe, type PushEmit } from "./hub";
import { keepSocket, type KeptSocket } from "./socket";
import { linkData, linkDataNow, localResult, saveLinkData, triedRecently, type ShellyLink } from "./links";
import { labelOf, tracked } from "./coverage";
import { normalizeHost, type Device, type DeviceControl, type DeviceKind, type Reading, formatEnergy, formatPower } from "./types";
import { fetchAgain } from "./again";

// Shelly Cloud Control API (shelly-api-docs.shelly.cloud/cloud-control-api).
// - OAuth: the owner signs in at my.shelly.cloud/oauth_login.html (client "shelly-diy"); the code is exchanged with a form
//   POST to <host>/oauth/auth and gives a 12 h JWT access token (its `user_api_url` claim names the account's server)
//   plus a refresh token that doesn't rotate. HTTP calls then carry `Authorization: Bearer`.
// - Cloud key: `auth_key` + server URI from the Shelly app (Settings → Home Settings → Access and permissions → Authorization cloud key).
// Listing: POST /device/all_status (+ /interface/device/list for the names set in the app), kept as the inventory
// (links.ts). Each device is then read and controlled on the local network (its own HTTP API: Gen1 REST, Gen2+ RPC)
// and through the cloud only when it doesn't answer there. Cloud commands: v2 /v2/devices/api/set/{switch,light,cover};
// since Dec 2026 the v1 control endpoints refuse auth_key. Restart and firmware update exist only locally.
// The account is limited to one call per second; going over answers 401 with `max_req` in the body.

export const SHELLY_CLIENT_ID = "shelly-diy";
export const SHELLY_LOGIN_URL = "https://my.shelly.cloud/oauth_login.html";
// Remembers a sign-in in progress: "<state>.<integration id>", httpOnly, ten minutes, sent only to the Shelly routes
export const SHELLY_STATE_COOKIE = "tiberius-shelly-oauth";
const DEFAULT_AUTH_HOST = "api.shelly.cloud";

type Creds = ShellyConfig;

function jwtClaims(jwt: string): Record<string, unknown> | null {
  try { return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")); } catch { return null; }
}

function hostFromJwt(jwt: string): string | null {
  const url = jwtClaims(jwt)?.user_api_url;
  return typeof url === "string" && url ? normalizeHost(url) : null;
}

// One call per second per account: calls for the same account wait their turn
const queues = ((globalThis as { __tiberiusShellyQueues?: Map<string, Promise<unknown>> }).__tiberiusShellyQueues ??= new Map());
function throttled<T>(account: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(account) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  queues.set(account, run.catch(() => {}).then(() => new Promise(r => setTimeout(r, 1100))));
  return run;
}

async function shellyFetch(c: Creds, path: string, init: { form?: Record<string, string>; json?: unknown } = {}) {
  const account = c.method === "key" ? c.authKey : c.host;
  return throttled(account, async () => {
    for (let attempt = 0; ; attempt++) {
      const url = new URL(`https://${c.host}${path}`);
      const headers: Record<string, string> = {};
      let body: string | undefined;
      if (c.method === "oauth") headers.Authorization = `Bearer ${c.accessToken}`;
      if (init.json !== undefined) {
        if (c.method === "key") url.searchParams.set("auth_key", c.authKey);
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(init.json);
      } else {
        const form = new URLSearchParams(init.form ?? {});
        if (c.method === "key") form.set("auth_key", c.authKey);
        headers["Content-Type"] = "application/x-www-form-urlencoded";
        body = form.toString();
      }
      const res = await fetchAgain(url, { method: "POST", headers, body }, { wait: 10_000, repeat: true });
      const text = await res.text();
      let json: Record<string, unknown> | null = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      const rateLimited = res.status === 429 || (res.status === 401 && text.includes("max_req"));
      if (rateLimited && attempt === 0) { await new Promise(r => setTimeout(r, 1500)); continue; }
      if (rateLimited) throw new Error("Shelly Cloud: too many requests (one per second); try again shortly");
      if (!res.ok || json?.isok === false) {
        const errors = json?.errors ? Object.values(json.errors as Record<string, string>).join(", ") : "";
        const message = (typeof json?.error === "string" ? json.error : "") || errors || text.slice(0, 120);
        throw Object.assign(new Error(`Shelly Cloud: HTTP ${res.status}${message ? `: ${message}` : ""}`), { status: res.status });
      }
      return json ?? {};
    }
  });
}

// ── OAuth ──

// The code is a JWT naming the account's server when Shelly sends one; otherwise the main API host takes it
export async function exchangeShellyCode(code: string): Promise<Extract<Creds, { method: "oauth" }>> {
  const host = hostFromJwt(code) ?? DEFAULT_AUTH_HOST;
  return tokenRequest(host, { client_id: SHELLY_CLIENT_ID, grant_type: "code", code });
}

async function tokenRequest(host: string, form: Record<string, string>, previousRefresh?: string): Promise<Extract<Creds, { method: "oauth" }>> {
  const res = await fetchAgain(`https://${host}/oauth/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  }, { wait: 10_000 });
  const json = await res.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !json.access_token) throw Object.assign(new Error(`Shelly sign-in failed: HTTP ${res.status}${json.error ? `: ${json.error}` : ""}`), { status: res.status });
  const exp = Number(jwtClaims(json.access_token)?.exp);
  return {
    method: "oauth",
    host: hostFromJwt(json.access_token) ?? host,
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? previousRefresh,
    expires: json.expires_in ? Date.now() + json.expires_in * 1000 : Number.isFinite(exp) ? exp * 1000 : Date.now() + 12 * 3600_000,
  };
}

// A token close to expiry is refreshed first and saved, so the next call starts with it
async function credentials(i: Integration): Promise<Creds> {
  const c = i.config as Creds & { provider: "shelly" };
  if (c.method !== "oauth" || !c.expires || c.expires - Date.now() > 5 * 60_000) return c;
  if (!c.refreshToken) throw new Error("The Shelly sign-in has expired. Sign in again.");
  const fresh = await tokenRequest(c.host, { client_id: SHELLY_CLIENT_ID, grant_type: "refresh_token", refresh_token: c.refreshToken }, c.refreshToken)
    .catch((err: unknown) => {
      // Only a refusal means it is over: Shelly Cloud out of reach is just that
      if ([400, 401, 403].includes((err as { status?: number }).status ?? 0)) throw new Error("The Shelly sign-in has expired. Sign in again.");
      throw err;
    });
  await updateIntegration(i.id, { config: { provider: "shelly", ...fresh } });
  return fresh;
}

// ── Devices ──

interface DevInfo { id: string; gen?: string; code?: string; online?: boolean }
type Status = Record<string, unknown> & { _dev_info?: DevInfo };

type Names = Record<string, string>;
// Lights with colours or a colour temperature (RGBW PM, bulbs)
const COLOR = /^(rgbw?|cct|rgbcct)$/;

// One of several is called by the name people gave it, else by its number
function channelControls(s: Status, multiple: (kind: string) => boolean, names: Names = {}): DeviceControl[] {
  const controls: DeviceControl[] = [];
  const label = (kind: string, n: number, base: string) => {
    const name = names[`${kind}:${n}`];
    return !multiple(kind) ? base : !name ? `${base} ${n + 1}` : base === "Power" || base === "Light" ? name : `${name} ${base.toLowerCase()}`;
  };
  const part = (kind: string, n: number) => ({ part: kind === "switch" ? "relay" as const : "light" as const, ...(multiple(kind) && names[`${kind}:${n}`] ? { named: true as const } : {}) });
  const percent = (key: string, name: string, value: unknown): DeviceControl =>
    ({ type: "number", key, label: name, value: typeof value === "number" ? value : null, min: 0, max: 100, step: 1, unit: "%" });
  if (s._dev_info?.gen === "G1") {
    (s.relays as { ison?: boolean }[] | undefined)?.forEach((r, n) => controls.push({ type: "switch", key: `switch:${n}`, label: label("switch", n, "Power"), on: !!r.ison, ...part("switch", n) }));
    (s.lights as { ison?: boolean; brightness?: number }[] | undefined)?.forEach((l, n) => {
      controls.push({ type: "switch", key: `light:${n}`, label: label("light", n, "Light"), on: !!l.ison, ...part("light", n) });
      if (typeof l.brightness === "number") controls.push(percent(`light:${n}:brightness`, label("light", n, "Brightness"), l.brightness));
    });
    (s.rollers as { current_pos?: number; positioning?: boolean }[] | undefined)?.forEach((r, n) => {
      coverButtons(controls, n, multiple("cover") ? ` ${n + 1}` : "");
      if (r.positioning && typeof r.current_pos === "number") controls.push(percent(`cover:${n}:position`, label("cover", n, "Position"), r.current_pos));
    });
    return controls;
  }
  for (const [k, v] of Object.entries(s)) {
    const m = k.match(/^(switch|light|cover|rgbw?|cct|rgbcct):(\d+)$/);
    if (!m || !v || typeof v !== "object") continue;
    const n = Number(m[2]);
    const x = v as { output?: boolean; brightness?: number; current_pos?: number; slat_pos?: number };
    if (m[1] === "cover") {
      coverButtons(controls, n, multiple("cover") ? ` ${names[k] ?? n + 1}` : "");
      // Only a calibrated cover reports its position
      if (typeof x.current_pos === "number") controls.push(percent(`cover:${n}:position`, label("cover", n, "Position"), x.current_pos));
      if (typeof x.slat_pos === "number") controls.push(percent(`cover:${n}:slat`, label("cover", n, "Slat position"), x.slat_pos));
    } else {
      // A wall display's relay is not its power: it has the name given to it on the display
      const own = isDisplay(s._dev_info?.code) && displayOf(s._dev_info!.id)?.relay, relay = isDisplay(s._dev_info?.code) && (own || "Relay");
      controls.push({ type: "switch", key: k, label: relay || label(m[1], n, m[1] === "switch" ? "Power" : "Light"), on: !!x.output, ...part(m[1], n), ...(own ? { named: true as const } : {}) });
      if (m[1] !== "switch" && typeof x.brightness === "number") controls.push(percent(`${k}:brightness`, label(m[1], n, "Brightness"), x.brightness));
    }
  }
  return controls;
}

function coverButtons(controls: DeviceControl[], n: number, suffix: string) {
  controls.push(
    { type: "button", key: `cover:${n}:open`, label: `Open${suffix}` },
    { type: "button", key: `cover:${n}:stop`, label: `Stop${suffix}` },
    { type: "button", key: `cover:${n}:close`, label: `Close${suffix}` },
  );
}

function countKind(s: Status, kind: string) {
  if (s._dev_info?.gen === "G1") return ((s[{ switch: "relays", light: "lights", cover: "rollers" }[kind] as string] as unknown[]) ?? []).length;
  return Object.keys(s).filter(k => k.startsWith(`${kind}:`)).length;
}

// Plugs by model code: SHPLG-S, SHPLG2-1, SNPL-00112EU, S3PL-00112EU…
const PLUG_CODE = /^(SHPLG|S\wPL-)/i;

// An IR Controller: it does nothing itself, the remotes added to it do
const IR_CODE = /^S\dCC-/i;

function kindOf(s: Status, controls: DeviceControl[], readings: Reading[]): DeviceKind {
  if (controls.some(c => c.key.startsWith("cover:"))) return "cover";
  if (controls.some(c => /^(light|rgbw?|cct|rgbcct):/.test(c.key))) return "light";
  if (IR_CODE.test(s._dev_info?.code ?? "")) return "remote";
  if (!controls.length) return readings.some(r => r.group !== "diagnostic") ? "sensor" : "other";
  return PLUG_CODE.test(s._dev_info?.code ?? "") ? "plug" : "switch";
}

type Meter = { total_act?: number; total_act_energy?: number; apower?: number; act_power?: number; total_act_power?: number; power?: number; aenergy?: { total?: number }; total?: number };

// Power now (W) and running energy total (Wh), summed over the device's meters
function metering(s: Status): { power?: number; energy?: number } {
  let power: number | undefined;
  let energy: number | undefined;
  const add = (w?: number, wh?: number) => {
    if (typeof w === "number") power = (power ?? 0) + w;
    if (typeof wh === "number") energy = (energy ?? 0) + wh;
  };
  if (s._dev_info?.gen === "G1") {
    (s.meters as Meter[] | undefined)?.forEach(m => add(m.power, typeof m.total === "number" ? m.total / 60 : undefined)); // G1 meters count watt-minutes
    (s.emeters as Meter[] | undefined)?.forEach(m => add(m.power, m.total));
  } else {
    for (const [k, v] of Object.entries(s)) {
      if (!v || typeof v !== "object") continue;
      const m = v as Meter;
      if (/^(switch|light|cover|pm1|rgbw?|cct|rgbcct):\d+$/.test(k)) add(m.apower, m.aenergy?.total);
      else if (/^em1:\d+$/.test(k)) add(m.act_power);
      else if (/^em:\d+$/.test(k)) add(m.total_act_power);
      else if (/^em1data:\d+$/.test(k)) add(undefined, m.total_act_energy);
      else if (/^emdata:\d+$/.test(k)) add(undefined, m.total_act);
    }
  }
  return { power: power === undefined ? undefined : Math.round(power * 10) / 10, energy };
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const round = (v: number, digits: number) => String(Math.round(v * 10 ** digits) / 10 ** digits);

function duration(seconds: number) {
  const d = Math.floor(seconds / 86400), h = Math.floor(seconds % 86400 / 3600), m = Math.floor(seconds % 3600 / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

// Gen2+ components read as controls, meters or device data above; any other component's plain values are still shown,
// and what is left of the known ones is listed in the device's report (toDevice)
const KNOWN = new Set(["switch", "light", "cover", "pm1", "em", "em1", "emdata", "em1data", "input", "temperature", "humidity", "devicepower", "illuminance", "smoke", "flood", "script", "motion"]);

// The unit of a value of such a component, by the name Shelly gives it everywhere
const UNITS: Record<string, string> = { voltage: "V", current: "A", apower: "W", ct: "K", brightness: "%" };
const TIMES = new Set(["last_updated_ts", "last_update_ts"]);

const title = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).replace(/_/g, " ");

// What the device reports, as readings (entities: sensors and diagnostics) and details (device info).
// Gen1 and Gen2+ name things differently.
// has: the names of its parts, its software, what was added to it, and the last press of an input (only when it is heard)
interface Has { names?: Names; version?: string; button?: string; added?: ShellyAdded[]; pressed?: (input: string) => string }
export function describe(s: Status, power?: number, energy?: number, { names = {}, version, button, added = [], pressed }: Has = {}) {
  const readings: Reading[] = [];
  const details: { label: string; value: string }[] = [];
  const read = (key: string, label: string, value: string | undefined, extra: Partial<Reading> = {}) => {
    if (value !== undefined) readings.push({ key, label, value, group: "sensor", ...extra });
  };
  const diag = (key: string, label: string, value: string | undefined, track = false) => read(key, label, value, { group: "diagnostic", track });
  const state = (key: string, label: string, value: string | undefined, words?: string[]) => read(key, label, value, { track: true, ...(words ? { words } : {}) });
  // One meter's (or phase's) values; its power is part of the device's total
  const meter = (key: string, name: string, x: Record<string, unknown>, field: string) => {
    read(`${key}:voltage`, `${name} voltage`, unit(x[`${field}voltage`], "V"));
    read(`${key}:current`, `${name} current`, unit(x[`${field}current`], "A", 2));
    read(`${key}:power`, `${name} power`, num(x[`${field}act_power`]) === undefined ? undefined : formatPower(num(x[`${field}act_power`])!));
    diag(`${key}:pf`, `${name} power factor`, num(x[`${field}pf`]) === undefined ? undefined : round(num(x[`${field}pf`])!, 2));
  };
  const returned = (key: string, name: string, wh: unknown) => { if (num(wh)) read(key, name, formatEnergy(num(wh)!)); };
  // Each channel's own share, where the device's total adds up several
  const share = (key: string, name: string, w: unknown, wh: unknown) => {
    if (num(w) !== undefined) read(`${key}:power`, `${name}power`, formatPower(num(w)!));
    if (num(wh) !== undefined) read(`${key}:energy`, `${name}energy`, formatEnergy(num(wh)!));
  };
  const onOff = (v: unknown) => typeof v === "boolean" ? (v ? "On" : "Off") : undefined;
  const openClosed = (v: boolean) => v ? "Open" : "Closed";
  const yesNo = (v: unknown) => typeof v === "boolean" ? (v ? "Yes" : "No") : undefined;
  const unit = (v: unknown, u: string, digits = 1) => { const n = num(v); return n === undefined ? undefined : `${round(n, digits)} ${u}`; };
  const g1 = s._dev_info?.gen === "G1", display = isDisplay(s._dev_info?.code);
  const obj = (k: string) => (s[k] && typeof s[k] === "object" ? s[k] : undefined) as Record<string, unknown> | undefined;

  if (power !== undefined) read("power", "Power", formatPower(power));
  if (energy !== undefined) read("energy", "Energy total", formatEnergy(energy));
  if (g1) {
    read("temperature", "Temperature", unit(obj("tmp")?.tC, "°C"));
    diag("device_temperature", "Device temperature", unit(s.temperature, "°C"));
    read("humidity", "Humidity", unit(obj("hum")?.value, "%", 0));
    read("battery", "Battery", unit(obj("bat")?.value, "%", 0));
    read("lux", "Illuminance", unit(obj("lux")?.value, "lx", 0));
    read("tilt", "Tilt", unit(obj("accel")?.tilt, "°", 0));
    const sensor = obj("sensor");
    if (typeof sensor?.state === "string") state("door", "Door", sensor.state === "open" ? "Open" : sensor.state === "close" ? "Closed" : title(sensor.state), ["Open", "Closed"]);
    if (typeof sensor?.motion === "boolean") state("motion", "Motion", sensor.motion ? "Detected" : "Clear");
    if (typeof s.flood === "boolean") state("flood", "Flood", s.flood ? "Detected" : "Clear");
    if (typeof s.smoke === "boolean") state("smoke", "Smoke", s.smoke ? "Detected" : "Clear");
    // Shelly Gas
    const gas = obj("gas_sensor")?.alarm_state, ppm = obj("concentration");
    if (typeof gas === "string") {
      state("gas", "Gas", /^(mild|heavy)$/.test(gas) ? "Detected" : gas === "none" ? "Clear" : title(gas));
      read("gas_leak", "Gas leak", title(gas));
    }
    if (ppm?.is_valid !== false) read("gas_level", "Gas level", unit(ppm?.ppm, "ppm", 0));
    const inputs = (s.inputs as { input?: number }[] | undefined) ?? [];
    inputs.forEach((x, n) => state(`input:${n}`, inputs.length > 1 ? `Input ${n + 1}` : "Input", x.input ? "On" : "Off"));
    for (const [name, label, field, u] of [["ext_temperature", "Temperature", "tC", "°C"], ["ext_humidity", "Humidity", "hum", "%"]]) {
      for (const [n, v] of Object.entries((obj(name) ?? {}) as Record<string, Record<string, unknown>>)) if (v && typeof v === "object") read(`${name}:${n}`, `${label} probe ${Number(n) + 1}`, unit(v[field], u));
    }
    const meters = (s.emeters as Record<string, unknown>[] | undefined) ?? [];
    meters.forEach((x, n) => {
      const name = meters.length > 1 ? `Meter ${n + 1}` : "Meter";
      if (x.is_valid === false) return;
      if (meters.length > 1) share(`emeter:${n}`, `${name} `, x.power, x.total);
      read(`emeter:${n}:voltage`, `${name} voltage`, unit(x.voltage, "V"));
      read(`emeter:${n}:current`, `${name} current`, unit(x.current, "A", 2));
      diag(`emeter:${n}:pf`, `${name} power factor`, num(x.pf) === undefined ? undefined : round(num(x.pf)!, 2));
      returned(`emeter:${n}:returned`, `${name} energy returned`, x.total_returned);
    });
    const plain = (s.meters as { power?: number; total?: number; is_valid?: boolean }[] | undefined ?? []).filter(x => x.is_valid !== false);
    if (plain.length > 1) plain.forEach((x, n) => share(`meter:${n}`, `Channel ${n + 1} `, x.power, num(x.total) === undefined ? undefined : x.total! / 60));
    if (s.overtemperature === true) state("overtemperature", "Overheating", "Yes");
    diag("rssi", "Wi-Fi signal", unit(obj("wifi_sta")?.rssi, "dBm", 0));
    diag("cloud", "Cloud", typeof obj("cloud")?.connected === "boolean" ? (obj("cloud")!.connected ? "Connected" : "Not connected") : undefined, true);
    const update = obj("update");
    if (typeof update?.has_update === "boolean") diag("firmware", "Firmware", update.has_update ? `Update available${typeof update.new_version === "string" ? `: ${update.new_version}` : ""}` : "Up to date", true);
    diag("uptime", "Uptime", num(s.uptime) === undefined ? undefined : duration(num(s.uptime)!));
    if (typeof update?.old_version === "string") details.push({ label: "Firmware", value: update.old_version });
    if (typeof obj("wifi_sta")?.ssid === "string") details.push({ label: "Wi-Fi", value: obj("wifi_sta")!.ssid as string });
    if (typeof s.mac === "string") details.push({ label: "MAC", value: s.mac });
  } else {
    const many = (kind: string) => Object.keys(s).filter(k => k.startsWith(`${kind}:`)).length > 1;
    for (const [k, v] of Object.entries(s)) {
      const m = k.match(/^([a-z0-9_]+):(\d+)$/);
      if (!m || !v || typeof v !== "object") continue;
      const x = v as Record<string, unknown>;
      const n = Number(m[2]);
      const suffix = many(m[1]) ? ` ${n + 1}` : "", name = names[k];
      // "Temperature 2", or "Boiler temperature" with the name given to it
      const called = (base: string, only = true) => !name || !(only || suffix) ? `${base}${suffix}` : name.toLowerCase().includes(base.toLowerCase()) ? name : `${name} ${base.toLowerCase()}`;
      if (["switch", "light", "cover", "pm1"].includes(m[1])) {
        if (suffix) share(k, name ? `${name} ` : `Channel${suffix} `, x.apower, (x.aenergy as { total?: number } | undefined)?.total);
        read(`${k}:voltage`, called("Voltage", false), unit(x.voltage, "V", 0));
        read(`${k}:current`, called("Current", false), unit(x.current, "A", 2));
        diag(`${k}:temperature`, called("Device temperature", false), unit((x.temperature as { tC?: number } | undefined)?.tC, "°C"));
        if (typeof x.source === "string") diag(`${k}:source`, called("Last command source", false), x.source);
        if (m[1] === "cover" && typeof x.state === "string") read(`${k}:state`, called("State", false), title(x.state), { track: true, quiet: true, words: ["Open", "Closed", "Opening", "Closing", "Stopped", "Calibrating"] });
        diag(`${k}:pf`, called("Power factor", false), num(x.pf) === undefined ? undefined : round(num(x.pf)!, 2));
        diag(`${k}:freq`, called("Frequency", false), unit(x.freq, "Hz"));
        returned(`${k}:returned`, called("Energy returned", false), (x.ret_aenergy as { total?: number } | undefined)?.total);
      } else if (m[1] === "em") {
        for (const p of ["a", "b", "c"]) meter(`${k}:${p}`, `Phase ${p.toUpperCase()}${suffix}`, x, `${p}_`);
        read(`${k}:total_current`, `Total current${suffix}`, unit(x.total_current, "A", 2));
        read(`${k}:n:current`, `Neutral current${suffix}`, unit(x.n_current, "A", 2));
      } else if (m[1] === "em1") {
        meter(k, many("em1") ? `Meter ${n + 1}` : "Meter", x, "");
      } else if (m[1] === "emdata") {
        returned(`${k}:returned`, `Energy returned${suffix}`, x.total_act_ret);
        for (const p of ["a", "b", "c"]) if (num(x[`${p}_total_act_energy`]) !== undefined) read(`${k}:${p}:energy`, `Phase ${p.toUpperCase()}${suffix} energy`, formatEnergy(num(x[`${p}_total_act_energy`])!));
      } else if (m[1] === "em1data") {
        if (suffix) share(k, `Meter${suffix} `, undefined, x.total_act_energy);
        returned(`${k}:returned`, `Energy returned${suffix}`, x.total_act_ret_energy);
      } else if (m[1] === "input") {
        // A button has no state (null), only presses
        if (pressed && !display && "state" in x && (x.state === null || x.state === undefined)) read(`${k}:press`, name ?? `Button${suffix}`, pressed(k), { track: true, words: PRESS_WORDS });
        state(k, name ? name : !display ? `Input${suffix}` : n ? `Side button ${n}` : "Wall switch", onOff(x.state));
        read(`${k}:percent`, called("Input level"), unit(x.percent, "%"));
        read(`${k}:counts`, called("Input count"), num((x.counts as { total?: number } | undefined)?.total)?.toString());
        read(`${k}:freq`, called("Input frequency"), unit(x.freq, "Hz"));
      } else if (m[1] === "temperature") {
        read(k, called("Temperature"), unit(x.tC, "°C"));
      } else if (m[1] === "humidity") {
        read(k, called("Humidity"), unit(x.rh, "%", 0));
      } else if (m[1] === "devicepower") {
        read(k, "Battery", unit((x.battery as { percent?: number } | undefined)?.percent, "%", 0));
        diag(`${k}:voltage`, "Battery voltage", unit((x.battery as { V?: number } | undefined)?.V, "V", 2));
        diag(`${k}:external`, "External power", yesNo((x.external as { present?: boolean } | undefined)?.present), true);
      } else if (m[1] === "illuminance") {
        read(k, called("Illuminance"), unit(x.lux, "lx", 0));
        if (typeof x.illumination === "string") read(`${k}:illumination`, `Room light${suffix}`, title(x.illumination), { track: true, quiet: true, words: ["Dark", "Twilight", "Bright"] });
      } else if (m[1] === "motion" && typeof x.motion === "boolean") {
        state(`${k}:motion`, `Motion${suffix}`, x.motion ? "Detected" : "Clear");
      } else if ((m[1] === "smoke" || m[1] === "flood") && typeof x.alarm === "boolean") {
        state(k, `${title(m[1])}${suffix}`, x.alarm ? "Detected" : "Clear");
      } else if (!KNOWN.has(m[1])) {
        const part = added.find(a => a.key === k), label = part?.name ?? name ?? `${COLOR.test(m[1]) ? "Light" : title(m[1])}${suffix}`;
        if (COLOR.test(m[1])) {
          diag(`${k}:temperature`, `${label} temperature`, unit((x.temperature as { tC?: number } | undefined)?.tC, "°C"));
          const wh = num((x.aenergy as { total?: number } | undefined)?.total);
          if (suffix && wh !== undefined) read(`${k}:energy`, `${label} energy`, formatEnergy(wh));
        }
        // Unknown to Tiberius: its plain values as they are, so nothing the device reports is hidden
        for (const [field, value] of Object.entries(x)) {
          if (field === "id" || TIMES.has(field) || value === null || typeof value === "object") continue;
          // A door or window (BLU Door/Window: "window:0" with open)
          if (field === "open" && typeof value === "boolean") { state(`${k}:open`, label, openClosed(value)); continue; }
          // The value of something with a name is what it is called
          const what = part?.name && /^(value|motion)$/.test(field) ? label : `${label} ${field.replace(/_/g, " ")}`, u = field === "value" ? part?.unit : UNITS[field];
          if (typeof value === "boolean") state(`${k}:${field}`, what, onOff(value));
          else read(`${k}:${field}`, what, `${value}${u && typeof value === "number" ? ` ${u}` : ""}`);
        }
      }
      // What a component says is wrong with it (overheating, overpower, a meter out of range…)
      if (KNOWN.has(m[1]) || COLOR.test(m[1])) {
        const errors = [x.errors].flat().filter((e): e is string => typeof e === "string");
        if (errors.length) state(`${k}:errors`, `${title(m[1])}${suffix} problem`, errors.map(e => title(e)).join(", "));
      }
    }
    if (display) {
      if (s["input:1"] && button) state("side_button", "Side button", button);
      const play = obj("media")?.playback as { enable?: boolean; media_meta?: { title?: string; artist?: string } } | undefined;
      if (typeof play?.enable === "boolean") state("sound", "Sound", play.enable ? "Playing" : "Not playing");
      read("sound:title", "Now playing", play?.enable ? [play.media_meta?.title, play.media_meta?.artist].filter(Boolean).join(" · ") || undefined : undefined);
    }
    const sys = obj("sys");
    diag("rssi", "Wi-Fi signal", unit(obj("wifi")?.rssi, "dBm", 0));
    diag("cloud", "Cloud", typeof obj("cloud")?.connected === "boolean" ? (obj("cloud")!.connected ? "Connected" : "Not connected") : undefined, true);
    const updates = sys?.available_updates as { stable?: { version?: string } } | undefined;
    // A device installing it says how far it is (its own connection: ota_progress)
    const ota = obj("_ota") as { progress?: number } | undefined;
    if (ota) readings.push({ key: "firmware", label: "Firmware", value: "Updating…", progress: ota.progress, group: "diagnostic", track: true });
    else if (updates) diag("firmware", "Firmware", updates.stable?.version ? `Update available: ${updates.stable.version}` : "Up to date", true);
    diag("restart_required", "Restart required", yesNo(sys?.restart_required), true);
    diag("uptime", "Uptime", num(sys?.uptime) === undefined ? undefined : duration(num(sys?.uptime)!));
    if (version) details.push({ label: "Firmware", value: version });
    if (typeof obj("wifi")?.ssid === "string") details.push({ label: "Wi-Fi", value: obj("wifi")!.ssid as string });
    if (typeof sys?.mac === "string") details.push({ label: "MAC", value: sys.mac });
  }
  return { readings, details };
}

function ipOf(s: Status) {
  const ip = s._dev_info?.gen === "G1" ? (s.wifi_sta as { ip?: string } | undefined)?.ip : (s.wifi as { sta_ip?: string } | undefined)?.sta_ip;
  return ip || undefined;
}

// ── Cloud inventory, local first ──

// The addresses in what the cloud says about a Bluetooth device: a Shelly near it may have it as added to itself too
const macsIn = (s: Status) => [...new Set((JSON.stringify(s).match(/\b(?:[\da-f]{2}:){5}[\da-f]{2}\b|\b[\da-f]{12}\b/gi) ?? []).map(hex))];

// The account's devices as the cloud lists them: status, each device's address and (for the inventory) the names
// set in the Shelly app
async function cloudStatus(c: Creds, withNames: boolean) {
  const all = await shellyFetch(c, "/device/all_status?show_info=true&no_shared=true") as { data?: { devices_status?: Record<string, Status> } };
  // Names as set in the Shelly app (undocumented app endpoint): without them the device id is shown
  const names: Record<string, string> = {};
  if (withNames) {
    try {
      const list = await shellyFetch(c, "/interface/device/list") as { data?: { devices?: Record<string, { id?: string; name?: string }> } };
      for (const [id, d] of Object.entries(list.data?.devices ?? {})) if (d?.name) names[d.id ?? id] = d.name;
    } catch { /* names are a nicety */ }
  }
  const statuses = new Map<string, Status>();
  const inventory: ShellyLink[] = [];
  for (const s of Object.values(all.data?.devices_status ?? {})) {
    const info = s._dev_info;
    if (!info?.id) continue;
    statuses.set(info.id, s);
    inventory.push({ id: info.id, name: names[info.id] ?? info.id, code: info.code, gen: info.gen, ip: ipOf(s), ...(isBluetooth(info) ? { macs: macsIn(s) } : {}) });
  }
  return { statuses, inventory };
}

// The inventory is read again in the background when older than this; a device the cloud doesn't list yet appears then
const INVENTORY_AGE = 10 * 60_000;
const refreshing = shared("shelly refreshing", () => new Set<number>());

// The names given to the parts of devices that don't answer locally (asleep, elsewhere), ten a call, asked once a day
const namesAsked = shared("shelly names asked", () => new Map<string, number>());
async function cloudNames(i: Integration, c: Creds, inventory: ShellyLink[]): Promise<Record<string, ShellyKnown>> {
  const found: Record<string, ShellyKnown> = {}, at = (d: ShellyLink) => `${i.id}:${d.id}`;
  const todo = inventory.filter(d => !isBluetooth(d) && (!d.ip || triedRecently(i.id, d.id)) && Date.now() - (namesAsked.get(at(d)) ?? 0) > 24 * 3600_000).slice(0, 50);
  for (let n = 0; n < todo.length; n += 10) {
    const some = todo.slice(n, n + 10);
    for (const d of some) namesAsked.set(at(d), Date.now());
    const list = await shellyFetch(c, "/v2/devices/api/get", { json: { ids: some.map(d => d.id), select: ["settings"] } }).catch(() => null) as unknown;
    if (!Array.isArray(list)) break;
    for (const x of list as { id?: string; settings?: unknown }[]) {
      const d = some.find(d => d.id === x?.id);
      if (d && x.settings) { const version = versionIn(x.settings); found[d.id] = { names: namesIn(x.settings, d.gen === "G1"), ...(version ? { version } : {}) }; }
    }
  }
  return found;
}

async function refreshInventory(i: Integration) {
  const c = await credentials(i), { statuses, inventory: read } = await cloudStatus(c, true), named = await cloudNames(i, c, read);
  const data = await linkData(i.id);
  // The names are read separately: when that fails, the known ones stay
  const names = new Map((data.shelly ?? []).map(d => [d.id, d.name]));
  const inventory = read.map(d => d.name === d.id ? { ...d, name: names.get(d.id) ?? d.id } : d);
  const here = new Set(inventory.map(d => d.id));
  const shellyAdded = Object.fromEntries(Object.entries(data.shellyAdded ?? {}).filter(([id]) => here.has(id)));
  const shellyKnown = Object.fromEntries([...Object.entries(data.shellyKnown ?? {}), ...Object.entries(named).map(([id, k]): [string, ShellyKnown] => [id, { ...data.shellyKnown?.[id], ...k }])].filter(([id]) => here.has(id)));
  const infrared = Object.fromEntries(Object.entries(data.infrared ?? {}).filter(([id]) => inventory.some(d => id.startsWith(`${d.id}-`))));
  await saveLinkData(i.id, { ...data, shelly: inventory, shellyAdded, shellyKnown, infrared, inventoryAt: Date.now() });
  return { statuses, inventory };
}

const LOCKED = "What it says on the local network";
// Devices that answered on the local network since Tiberius started: one missed answer takes none of their buttons away
const reached = shared("shelly reached", () => new Set<string>());
// What each device's own connection says now, by "integration:device"
const connectedNow = shared("shelly connected now", () => new Map<string, () => Status | null>());
// A device's own HTTP API: Gen1 /status, Gen2+ RPC Shelly.GetStatus (the same shapes the cloud relays). Not answering,
// asking for a password (local authentication on), or another device at that address (its MAC doesn't match): null
async function localStatus(d: ShellyLink): Promise<Status | null> {
  if (!d.ip) return null;
  const g1 = d.gen === "G1";
  try {
    const res = await fetch(`http://${d.ip}/${g1 ? "status" : "rpc/Shelly.GetStatus"}`, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    problem(d.id, LOCKED, res.status === 401 ? "It asks for a password there (local authentication is on), so only what the cloud passes on is shown" : undefined);
    if (!res.ok) return null;
    const s = await res.json() as Status;
    if (!sameDevice(d, s)) return null;
    if (isDisplay(d.code)) await readDisplay(d);
    reached.add(d.id);
    return { ...s, _dev_info: { id: d.id, gen: d.gen, code: d.code, online: true } };
  } catch { return null; }
}

// The cloud calls an IR Controller Gen4 "G2": the name on the box is right
const generation = (d: ShellyLink) => shellyModel(d.code)?.match(/\bGen\d$/)?.[0].replace("Gen", "Gen ") ?? d.gen!.replace(/^GBLE$/, "BLU").replace(/^G(?=\d)/, "Gen ");

// Left out of a device's report: ids, clocks, and per-minute history
const NOISE = /^_dev_info|^_ota|(^|\.)(id|by_minute|minute_ts|unixtime|time|timestamp|last_sync_ts|counters|_updated|last_updated?_ts|serial|cfg_changed_cnt|cfg_rev|kvs_rev|schedule_rev|webhook_rev)(\.|$)|media_meta\.(position|thumb)$/;

// Which Shelly passes on what a Bluetooth device says, by the device's id or address
const heardBy = shared("shelly heard by", () => new Map<string, { id: string; name: string }>());

// What the cloud said last about a Bluetooth device: shown again when a Shelly near it hears a press
const lastSaid = shared("shelly bluetooth said", () => new Map<string, Status>());

// A device, and those added to it
function devicesFrom(i: Integration, d: ShellyLink, status: Status | undefined, via: "local" | "cloud"): Device[] {
  if (isBluetooth(d) && status) { lastSaid.set(d.id, status); status = withHeard(d.id, status); }
  const added = addedTo(i.id, d), device = toDevice(d, status, via, added, knownTo(i.id, d));
  return [device, ...addedDevices(d, device, status ?? {}, added, addr => (heardBy.get(`${i.id}:${addr}`)?.id ?? d.id) !== d.id, linkDataNow(i.id).infrared)];
}

// Bluetooth devices are heard by every Shelly near them, and may be in the account by themselves as well: each is shown once
function shareOut(i: Integration, inventory: ShellyLink[], answers: (d: ShellyLink) => boolean) {
  for (const key of heardBy.keys()) if (key.startsWith(`${i.id}:`)) heardBy.delete(key);
  const own = inventory.filter(isBluetooth);
  for (const d of [...inventory].sort((a, b) => Number(answers(b)) - Number(answers(a)))) {
    for (const addr of addressesOf(addedTo(i.id, d))) {
      const listed = own.find(x => hex(x.id).includes(addr) || x.macs?.includes(addr));
      if (listed) heardBy.set(listed.id, heardBy.get(listed.id) ?? { id: d.id, name: d.name });
      if (!heardBy.has(`${i.id}:${addr}`)) heardBy.set(`${i.id}:${addr}`, listed ?? d);
    }
  }
}

export function toDevice(d: ShellyLink, status: Status | undefined, via: "local" | "cloud", added: ShellyAdded[] = [], known?: ShellyKnown): Device {
  const all = status && tracked(withoutAdded(status, added), { ignore: NOISE });
  const s = all?.value;
  const through = heardBy.get(d.id);
  const radio = isBluetooth(d) ? { radio: "bluetooth" as const, ...(through ? { through } : {}) } : {};
  if (!s || !all) return { id: d.id, name: d.name, model: shellyModel(d.code), kind: "other", online: false, ip: d.ip, via: "cloud", ...radio, controls: [], readings: [], details: [{ label: "Device id", value: d.id }], report: { more: [], missed: problemsOf(d.id) } };
  const controls = channelControls(s, kind => countKind(s, kind) > 1, known?.names);
  const { power, energy } = metering(s);
  const { readings, details: more } = describe(s, power, energy, { ...known, added, ...(via === "local" ? { button: displayOf(d.id)?.button, pressed: input => pressedAt(`${d.id}/${input}`) ?? NOT_PRESSED } : {}) });
  const ip = ipOf(s) ?? d.ip;
  const g1 = d.gen === "G1";
  // Restart and firmware update exist only on the device's own API, so they are offered when it answers locally, or did
  const display = isDisplay(d.code), screen = display && via === "local" && !!displayOf(d.id)?.methods.has("Ui.Tap");
  if (via === "local") {
    if (display) controls.push(...displayControls(d.id, s));
  }
  const update = g1 ? (s.update as { has_update?: boolean } | undefined)?.has_update : !!(s.sys as { available_updates?: { stable?: unknown } } | undefined)?.available_updates?.stable;
  const here = via === "local" || reached.has(d.id);
  if (here) {
    controls.push({ type: "button", key: "sys:restart", label: "Restart" });
    if (update) controls.push({ type: "button", key: "sys:update", label: "Update firmware" });
  }
  const updateNote = here || !update ? undefined : problemsOf(d.id).some(p => p.what === LOCKED) ? "It has a password of its own, so only the Shelly app can install it" : "Tiberius can't reach it on the local network, so only the Shelly app can install it";
  const kind = display ? "display" as const : kindOf(s, controls.filter(x => !/^sys:/.test(x.key)), readings);
  const virtual = virtualsOf(status, added, via === "local");
  controls.push(...virtual.controls);
  readings.push(...virtual.readings);
  // A Bluetooth button of the account, pressed near a Shelly that has it too
  if (isBluetooth(d)) {
    const addr = pressedAddresses().find(a => hex(d.id).includes(a) || d.macs?.includes(a)), pressed = addr && pressedAt(`ble:${addr}`);
    if (pressed || (through && isBleButton(d.code))) readings.push({ key: "press", label: "Last press", value: pressed || NOT_PRESSED, group: "sensor", track: true });
  }
  const connection = via === "local" ? `Local network: ${ip}`
    : isBluetooth(d) ? (heardDirectly(d.id) ? `Bluetooth: ${heardDirectly(d.id)} hears it and tells Tiberius on the local network` : "Bluetooth: a Shelly near it passes on what it says, through the Shelly cloud")
    : !d.ip ? "Cloud: the cloud gave no address for it"
    : `Cloud: it didn't answer at ${d.ip} (asleep on battery, or a local password is set; tried again in a few minutes)`;
  const details = [
    ...(d.code ? [{ label: "Model", value: shellyModel(d.code) === d.code ? d.code : `${shellyModel(d.code)} (${d.code})` }] : []),
    ...(d.gen ? [{ label: "Generation", value: generation(d) }] : []),
    { label: "Device id", value: d.id },
    ...(ip ? [{ label: "IP address", value: ip }] : []),
    ...more,
    { label: "Connection", value: connection },
  ];
  // A button's empty state: its presses are shown
  const buttons = new Set(readings.filter(r => /^input:\d+:press$/.test(r.key)).map(r => labelOf("", [r.key.slice(0, -6), "state"])));
  const adds = IR_CODE.test(d.code ?? "") ? { adds: "Add a remote to it in the Shelly app or on its own web page: it shows here by itself, as a device with its buttons. An air conditioner needs one button only: Tiberius knows its signals from that." } : {};
  return { id: d.id, name: d.name, model: shellyModel(d.code), kind, online: s._dev_info?.online !== false, ip, via, ...radio, ...adds, ...(updateNote ? { updateNote } : {}), power, energy, controls, readings, details, ...(screen ? { live: true, screen: true } : {}), report: {
    more: [...all.left().filter(r => !buttons.has(r.label)), ...virtual.more, ...(display && via === "local" ? displayOf(d.id)?.more ?? [] : []), ...(via === "cloud" ? heardRow(status?._updated) : [])],
    missed: problemsOf(d.id),
  } };
}

// check: the integration's Check. The names, of the devices and of their parts, are read now
export async function listShellyDevices(i: Integration, check = false): Promise<Device[]> {
  clock.prefs = await getDateTimePrefs();
  const data = await linkData(i.id);
  let cloud: Promise<Map<string, Status>> | null = null;
  if (check) for (const key of namesAsked.keys()) if (key.startsWith(`${i.id}:`)) namesAsked.delete(key);
  // When the cloud doesn't answer a Check, the devices on the local network are still read
  const known = data.shelly, fresh = !known || check ? await refreshInventory(i).catch(err => { if (!known) throw err; return null; }) : null;
  const inventory = fresh?.inventory ?? known!;
  if (fresh) cloud = Promise.resolve(fresh.statuses);
  else if (Date.now() - (data.inventoryAt ?? 0) > INVENTORY_AGE && !refreshing.has(i.id)) {
    refreshing.add(i.id);
    refreshInventory(i).catch(() => {}).finally(() => refreshing.delete(i.id));
  }
  // Only the devices that don't answer locally need the cloud: one call for all of them, started at once when some
  // are known not to answer, else only if one fails now
  const viaCloud = () => {
    if (!cloud) { cloud = credentials(i).then(c => cloudStatus(c, false)).then(r => r.statuses); cloud.catch(() => {}); }
    return cloud;
  };
  if (inventory.some(d => !d.ip || triedRecently(i.id, d.id))) viaCloud();
  const local = await Promise.all(inventory.map(async d => {
    // A busy device can leave a question unanswered while its own connection is fine: then that one counts
    const connected = () => connectedNow.get(`${i.id}:${d.id}`)?.() ?? null;
    if (!d.ip || (triedRecently(i.id, d.id) && !connected())) return null;
    const s = await localStatus(d) ?? connected();
    localResult(i.id, d.id, !!s);
    if (s) {
      await readAdded(i.id, d, s, check);
      answered(devicesFrom(i, d, s, "local")[0]);   // what is added to it may be heard by another one too: with all of them
    }
    return s;
  }));
  // The cloud failing is only an error when no device answered locally either
  let failure = "";
  const statuses = local.some(s => !s) ? await viaCloud().catch((err: unknown) => { if (!local.some(Boolean)) throw err; failure = err instanceof Error ? err.message : String(err); return null; }) : null;
  shareOut(i, inventory, d => !!local[inventory.indexOf(d)]);
  syncs.get(i.id)?.(inventory);
  return inventory.flatMap((d, n) => {
    const now = devicesFrom(i, d, local[n] ?? statuses?.get(d.id), local[n] ? "local" : "cloud");
    const last = !local[n] && failure ? lastFromCloud(i.id, d.id, failure) : undefined;
    return last ? [last, ...now.slice(1)] : now;
  })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Pushes ──
// - Gen2+ devices on the local network: their RPC WebSocket (ws://<ip>/rpc). A request with a "src" registers the
//   connection for notifications; NotifyStatus then carries each change (only what changed, merged into the status),
//   NotifyFullStatus all of it. Devices with a local password refuse it and stay polled.
// - Signed in with OAuth: Shelly Cloud's Real Time Events (wss://<server>:6113/shelly/wss/hk_sock?t=<token>,
//   shelly-api-docs.shelly.cloud/cloud-control-api/real-time-events): Shelly:StatusOnChange and Shelly:Online for every
//   device of the account. A device that answers locally is then read there (one device, no cloud call).
// - Gen1 devices with a cloud key: polled (their push, CoIoT, is UDP multicast that a container rarely receives).

const syncs = ((globalThis as { __tiberiusShellySync?: Map<number, (links: ShellyLink[]) => void> }).__tiberiusShellySync ??= new Map());

// Nested objects merged (a NotifyStatus names only the fields that changed)
function merge(into: Record<string, unknown>, from: Record<string, unknown>) {
  const out = { ...into };
  for (const [k, v] of Object.entries(from)) {
    const was = out[k];
    out[k] = v && typeof v === "object" && !Array.isArray(v) && was && typeof was === "object" && !Array.isArray(was)
      ? merge(was as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out;
}

const hex = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
const sameMac = (d: ShellyLink, mac: unknown) => !!hex(mac) && hex(mac).endsWith(hex(d.id).slice(-6));
const sameDevice = (d: ShellyLink, s: Status) => sameMac(d, d.gen === "G1" ? s.mac : (s.sys as { mac?: string } | undefined)?.mac);

// Said when something is added to a device, renamed or removed
const ADDED_EVENT = /^(component_added|component_removed|config_changed|code_learned)$/;
interface Live { ip: string; socket: KeptSocket; status: Status | null; behind: string[]; show: () => void }   // behind: the devices added to it

export function watchShelly(i: Integration, emit: PushEmit) {
  const src = `tiberius-${i.id}-${Math.random().toString(36).slice(2, 8)}`;
  const local = new Map<string, Live>();
  const cloudStatuses = new Map<string, Status>();
  let links: ShellyLink[] = [];
  let cloudOpen = false;

  const report = () => emit.covers(cloudOpen ? "all" : [...local].filter(([, l]) => l.status).flatMap(([id, l]) => [id, ...l.behind]));
  const linkOf = (id: string) => links.find(l => l.id === id);

  // A press of a button: of an input, or of a Bluetooth device, which may be in the account by itself too
  const pressed = (d: ShellyLink, e: { component?: unknown; event?: unknown; idx?: unknown }, show: () => void) => {
    if (/^input:\d+$/.test(String(e.component))) { press(`${d.id}/${e.component}`, e.event, undefined, show); return; }
    const from = bleEvent(addedTo(i.id, d), e);
    if (from) press(`ble:${from.addr}`, e.event, from.button, () => {
      show();
      const own = links.find(l => isBluetooth(l) && (hex(l.id).includes(from.addr) || l.macs?.includes(from.addr))), said = own && lastSaid.get(own.id);
      if (own && said) emit.devices(devicesFrom(i, own, said, "cloud"));
    });
  };

  // What a Shelly near a BLU sensor heard it say: shown at once, before the cloud says the same
  const settle = new Map<string, ReturnType<typeof setTimeout>>();
  const nearby = (by: ShellyLink, e: { event?: unknown; data?: unknown }) => {
    for (const { addr, advert } of advertsIn(e)) {
      const own = links.find(l => isBluetooth(l) && addressesIn(l).includes(addr));
      const said = own && hearSensor(own.id, by.name, advert);
      if (!own || !said) continue;
      const show = () => { const s = cloudStatuses.get(own.id) ?? lastSaid.get(own.id); if (s) emit.devices(devicesFrom(i, own, s, "cloud")); };
      const before = cloudStatuses.get(own.id) ?? lastSaid.get(own.id);
      if (before) {
        const now = { ...withValues(before, said.values), _dev_info: { ...before._dev_info!, id: own.id, online: true }, _updated: Math.floor(Date.now() / 1000) };
        cloudStatuses.set(own.id, now);
        lastSaid.set(own.id, now);
        clearTimeout(settle.get(own.id));
        settle.set(own.id, setTimeout(show, SETTLED).unref());   // what the cloud said since then counts
      }
      for (const [event, idx] of said.presses) press(`ble:${addr}`, event, idx > 0 || severalButtons(own.code) ? idx + 1 : undefined, show);
      show();
    }
  };
  const sensors = () => [...new Set(links.filter(isBluetooth).flatMap(addressesIn))].sort();
  const listen = (l: Live) => { if (l.status) void listenOn(l.ip, sensors()); };
  const hourly = setInterval(() => local.forEach(listen), 60 * 60_000).unref();

  const ask = (s: KeptSocket) => s.send({ id: 1, src, method: "Shelly.GetStatus" });

  const sync = (inventory: ShellyLink[]) => {
    const before = sensors().join();
    links = inventory;
    if (sensors().join() !== before) local.forEach(listen);
    const wanted = new Map(inventory.filter(d => d.ip && d.gen && d.gen !== "G1").map(d => [d.id, d]));
    for (const [id, l] of local) {
      if (wanted.get(id)?.ip !== l.ip) { l.socket.close(); local.delete(id); connectedNow.delete(`${i.id}:${id}`); }
    }
    for (const [id, d] of wanted) {
      const connected = local.get(id);
      if (connected) { connected.show(); continue; }   // what is added to it may have been read since
      const entry: Live = { ip: d.ip!, socket: null!, status: null, behind: [], show: () => {} };
      const show = entry.show = () => {
        if (!entry.status) return;
        const now = devicesFrom(i, linkOf(id) ?? d, entry.status, "local"), behind = now.slice(1).map(x => x.id);
        emit.devices(now);
        if (behind.join() !== entry.behind.join()) { entry.behind = behind; report(); }
      };
      // Something was added to it, changed or removed: its values are asked for again, and the list of devices is made anew
      const look = (always: boolean) => {
        if (!entry.status) return;
        readAdded(i.id, linkOf(id) ?? d, entry.status, always).then(changed => { if (changed) { ask(entry.socket); emit.changed(); } }, () => {});
      };
      if (isDisplay(d.code)) showDisplay.set(id, show);
      connectedNow.set(`${i.id}:${id}`, () => entry.status);
      askAgain.set(`${i.id}:${id}`, () => { if (entry.status) ask(entry.socket); });
      entry.socket = keepSocket({
        name: `Shelly ${d.ip}`,
        quiet: true,
        url: async () => `ws://${d.ip}/rpc`,
        onOpen: ask,
        onMessage: data => {
          let m: { id?: number; method?: string; params?: Record<string, unknown>; result?: Status };
          try { m = JSON.parse(data); } catch { return; }
          const link = linkOf(id) ?? d;
          if (m.id === 1 && m.result) {
            if (!sameDevice(link, m.result)) return;   // another device at that address now
            const first = !entry.status;
            entry.status = { ...m.result, _dev_info: { id, gen: link.gen, code: link.code, online: true } };
            if (!first) { show(); return; }
            localResult(i.id, id, true);
            reached.add(id);
            report();
            listen(entry);
            emit.changed();   // connected: read once (the integration's status)
            if (isDisplay(link.code)) readDisplay(link).then(show, () => {});
          } else if (m.method === "NotifyEvent") {
            const events = Array.isArray(m.params?.events) ? m.params.events as { component?: unknown; event?: unknown; idx?: unknown; data?: unknown }[] : [];
            for (const e of events) nearby(link, e);
            const ota = events.findLast(e => /^ota_/.test(String(e.event))) as { event: string; progress_percent?: unknown } | undefined;
            if (ota && entry.status) {
              const { _ota: _was, ...rest } = entry.status;
              void _was;
              entry.status = ota.event === "ota_error" ? rest as Status : { ...rest, _ota: { progress: typeof ota.progress_percent === "number" ? ota.progress_percent : undefined } } as Status;
              show();
            }
            if (events.some(e => ADDED_EVENT.test(String(e.event)))) look(true);
            if (!isDisplay(link.code)) { for (const e of events) pressed(link, e, show); return; }
            // A display's side buttons, and its screen's settings changed on the display itself
            for (const e of events) displayButton(id, e.component, e.event, show);
            if (events.some(e => e.event === "config_changed")) readDisplay(link).then(show, () => {});
            return;
          } else if (entry.status && (m.method === "NotifyStatus" || m.method === "NotifyFullStatus") && m.params) {
            const { ts: _ts, ...changes } = m.params;
            void _ts;
            entry.status = m.method === "NotifyFullStatus"
              ? { ...changes, _dev_info: entry.status._dev_info } as Status
              : merge(entry.status, changes) as Status;
            look(false);
          } else return;
          show();
        },
        onClose: () => { if (entry.status) { entry.status = null; report(); emit.changed(); } },
      });
      local.set(id, entry);
    }
    report();
  };

  // A cloud push about a device: read where it answers (its own connection, else its local API), else the cloud's status
  async function cloudEvent(id: string, apply: (s: Status) => Status) {
    const link = linkOf(id);
    if (!link) { emit.changed(); return; }   // a device the inventory doesn't have yet
    if (local.get(id)?.status) return;       // its own connection already said it
    const before = cloudStatuses.get(id) ?? { _dev_info: { id, gen: link.gen, code: link.code } };
    const now = apply(before);
    cloudStatuses.set(id, now);
    if (link.ip && !triedRecently(i.id, id) && now._dev_info?.online !== false) {
      const s = await localStatus(link);
      localResult(i.id, id, !!s);
      if (s) { emit.devices(devicesFrom(i, link, s, "local")); return; }
    }
    emit.devices(devicesFrom(i, link, now, "cloud"));
  }

  let cloud: KeptSocket | null = null;
  if (i.config.provider === "shelly" && i.config.method === "oauth") {
    cloud = keepSocket({
      name: `Shelly Cloud (${i.name})`,
      url: async () => {
        const fresh = await getIntegration(i.id);
        if (!fresh) return null;
        const c = await credentials(fresh);
        if (c.method !== "oauth" || !c.accessToken) return null;
        return `wss://${c.host}:6113/shelly/wss/hk_sock?t=${encodeURIComponent(c.accessToken)}`;
      },
      onOpen: async () => {
        cloudOpen = true;
        report();
        // The statuses the events are merged into
        try {
          const fresh = await getIntegration(i.id);
          if (fresh) for (const [id, s] of (await cloudStatus(await credentials(fresh), false)).statuses) cloudStatuses.set(id, s);
        } catch { /* filled in by the events */ }
        emit.changed();
      },
      onMessage: data => {
        let m: { event?: string; device?: { id?: string }; status?: Record<string, unknown>; online?: number };
        try { m = JSON.parse(data); } catch { return; }
        const id = m.device?.id;
        if (!id) return;
        if (m.event === "Shelly:StatusOnChange" && m.status) {
          const status = m.status;
          cloudEvent(id, s => merge(s, status) as Status).catch(() => {});
        } else if (m.event === "Shelly:Online") {
          const online = m.online === 1;
          cloudEvent(id, s => ({ ...s, _dev_info: { ...s._dev_info, id, online } })).catch(() => {});
        }
      },
      onClose: () => { cloudOpen = false; report(); emit.changed(); },
    });
  }

  // New firmware is on it: which one is asked again, of the device or else of the cloud, and once more a minute later, as the cloud
  // takes a while to know. Until then none is shown rather than the old one
  const software = async (d: ShellyLink) => {
    const s = local.get(d.id)?.status ?? await localStatus(d);
    localResult(i.id, d.id, !!s);
    if (s) await readAdded(i.id, d, s, true);
    else { namesAsked.delete(`${i.id}:${d.id}`); await refreshInventory(i); }
    emit.changed();
  };
  const renewed = new Map<string, string>(), later = new Set<ReturnType<typeof setTimeout>>();
  const unfollow = subscribe(c => {
    if (c.integrationId !== i.id) return;
    for (const { id, updating: u } of c.changed) {
      const d = linkOf(id);
      if (u?.state !== "done" || !d || d.gen === "G1" || renewed.get(id) === u.at) continue;
      renewed.set(id, u.at);
      const known = linkDataNow(i.id).shellyKnown?.[id];
      if (known) delete known.version;
      for (const ms of [0, 60_000]) { const t = setTimeout(() => { later.delete(t); software(d).catch(() => {}); }, ms).unref(); later.add(t); }
    }
  });

  syncs.set(i.id, sync);
  linkData(i.id).then(d => { if (syncs.get(i.id) === sync) sync(d.shelly ?? []); }).catch(() => {});
  return () => {
    if (syncs.get(i.id) === sync) syncs.delete(i.id);
    cloud?.close();
    unfollow();
    later.forEach(clearTimeout);
    clearInterval(hourly);
    for (const t of settle.values()) clearTimeout(t);
    for (const [id, l] of local) { l.socket.close(); connectedNow.delete(`${i.id}:${id}`); }
    local.clear();
  };
}

// The device's own API: Gen2+ RPC, Gen1 REST
function localCommand(d: ShellyLink, kind: string, channel: number, action: string | undefined, value: unknown): string | null {
  const percent = typeof value === "number" && value >= 0 && value <= 100 ? Math.round(value) : undefined;
  if (d.gen === "G1") {
    if (kind === "sys") return action === "restart" ? "/reboot" : action === "update" ? "/ota?update=true" : null;
    if (kind === "cover") {
      if (action === "position" && percent !== undefined) return `/roller/${channel}?go=to_pos&roller_pos=${percent}`;
      return action === "open" || action === "close" || action === "stop" ? `/roller/${channel}?go=${action}` : null;
    }
    if (action === "brightness") return kind === "light" && percent !== undefined ? `/light/${channel}?turn=on&brightness=${percent}` : null;
    if (action || typeof value !== "boolean") return null;
    return `/${kind === "light" ? "light" : "relay"}/${channel}?turn=${value ? "on" : "off"}`;
  }
  if (kind === "sys") return action === "restart" ? "/rpc/Shelly.Reboot" : action === "update" ? "/rpc/Shelly.Update?stage=stable" : null;
  if (kind === "cover") {
    if (action === "position" && percent !== undefined) return `/rpc/Cover.GoToPosition?id=${channel}&pos=${percent}`;
    if (action === "slat" && percent !== undefined) return `/rpc/Cover.GoToPosition?id=${channel}&slat_pos=${percent}`;
    return action === "open" || action === "close" || action === "stop" ? `/rpc/Cover.${action[0].toUpperCase()}${action.slice(1)}?id=${channel}` : null;
  }
  const light = { light: "Light", rgb: "RGB", rgbw: "RGBW", cct: "CCT", rgbcct: "RGBCCT" }[kind];
  if (action === "brightness") return light && percent !== undefined ? `/rpc/${light}.Set?id=${channel}&on=true&brightness=${percent}` : null;
  if (action || typeof value !== "boolean") return null;
  return `/rpc/${light ?? "Switch"}.Set?id=${channel}&on=${value}`;
}

// The address may have gone to another Shelly since: it is asked who it is before it is told to do something
async function isThere(d: ShellyLink): Promise<boolean> {
  try {
    const res = await fetch(`http://${d.ip}/shelly`, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    return res.ok && sameMac(d, ((await res.json()) as { mac?: string }).mac);
  } catch { return false; }
}

// A Wall Display's screen (GET /screenshot) and a touch on it. Pictures come one after another: who is at the address is
// asked once a minute, not for each
const met = shared("shelly displays met", () => new Map<string, number>());
async function displayAt(i: Integration, deviceId: string): Promise<ShellyLink> {
  const d = (await linkData(i.id)).shelly?.find(x => x.id === deviceId);
  if (!d || !isDisplay(d.code)) throw new Error("This device has no screen");
  const at = `${d.id} ${d.ip}`;
  if (!d.ip || (Date.now() - (met.get(at) ?? 0) > 60_000 && !await isThere(d))) throw new Error("The display doesn't answer on the local network");
  if (Date.now() - (met.get(at) ?? 0) > 60_000) met.set(at, Date.now());
  return d;
}
export const shellyPicture = async (i: Integration, deviceId: string, seen?: string) => displayPicture(await displayAt(i, deviceId), seen);
export const shellyTouch = async (i: Integration, deviceId: string, t: Touch) => { const d = await displayAt(i, deviceId); return touching(d, () => touchDisplay(d, t)); };

// Connected Shellys, asked for their status once more
const askAgain = shared("shelly ask again", () => new Map<string, () => void>());

// The protocol an air conditioner is told in: tried, chosen, or what it is now put right. Answers what was done, for the audit log
export async function setInfrared(i: Integration, deviceId: string, what: AirChange): Promise<string> {
  const { by, done } = await changeAir(i.id, deviceId, what, isThere, (k, v) => expectChange(i.id, deviceId, k, v));
  askAgain.get(`${i.id}:${by}`)?.();                      // its other pages show it too
  return done;
}

export async function shellyAction(i: Integration, deviceId: string, key: string, value: unknown) {
  if (DISPLAY_KEY.test(key)) { const d = await displayAt(i, deviceId); return touching(d, () => displayAction(d, key, value)); }
  if (ADDED_KEY.test(key)) {
    const by = await addedAction(i.id, deviceId, key, value, isThere, (k, v) => expectChange(i.id, deviceId, k, v));
    askAgain.get(`${i.id}:${by}`)?.();                    // what it says it sent last is what an air conditioner is on
    return;
  }
  const m = key.match(/^(switch|light|cover|rgbw?|cct|rgbcct):(\d+)(?::(open|stop|close|position|slat|brightness))?$/);
  const sys = key.match(/^sys:(restart|update)$/);
  if (!m && !sys) throw new Error("Unsupported action");
  const kind = m ? m[1] : "sys";
  const channel = m ? Number(m[2]) : 0;
  const action = m ? m[3] : sys![1];
  // Locally first
  const d = (await linkData(i.id)).shelly?.find(x => x.id === deviceId);
  const path = d?.ip ? localCommand(d, kind, channel, action, value) : null;
  if (d?.ip && path && (await isThere(d) || (kind === "sys" && await isThere(d)))) {
    const res = await fetch(`http://${d.ip}${path}`, { signal: AbortSignal.timeout(4000), cache: "no-store" }).catch(() => null);
    if (res?.ok) return;
  }
  if (kind === "sys") throw new Error("It doesn't answer on the local network now, which this needs. Try again in a moment");
  // Then through the cloud
  const c = await credentials(i);
  const percent = typeof value === "number" && value >= 0 && value <= 100 ? Math.round(value) : undefined;
  if (kind === "cover") {
    if (action === "position" || action === "slat") {
      if (percent === undefined) throw new Error("Unsupported action");
      await shellyFetch(c, "/v2/devices/api/set/cover", { json: { id: deviceId, channel, ...(action === "position" ? { position: percent } : { slatPosition: percent }) } });
    } else if (action) {
      await shellyFetch(c, "/v2/devices/api/set/cover", { json: { id: deviceId, channel, position: action } });
    } else throw new Error("Unsupported action");
    return;
  }
  if (action === "brightness") {
    if (kind === "switch" || percent === undefined) throw new Error("Unsupported action");
    await shellyFetch(c, "/v2/devices/api/set/light", { json: { id: deviceId, channel, on: true, brightness: percent } });
    return;
  }
  if (action || typeof value !== "boolean") throw new Error("Unsupported action");
  await shellyFetch(c, `/v2/devices/api/set/${kind === "switch" ? "switch" : "light"}`, { json: { id: deviceId, channel, on: value } });
}

export function newShellyKeyConfig(host: string, authKey: string): ShellyConfig {
  return { method: "key", host: normalizeHost(host), authKey: authKey.trim() };
}
