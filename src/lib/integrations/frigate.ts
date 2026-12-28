import crypto from "crypto";
import http from "http";
import https from "https";
import { PassThrough, type Readable } from "stream";
import WebSocket from "ws";
import { formatRecent, type DateTimePrefs } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { ffmpeg, started, TO_H264 } from "./ffmpeg";
import type { PushEmit } from "./hub";
import { keepSocket } from "./socket";
import type { FrigateConfig } from "./store";
import { tracked } from "./coverage";
import type { Device, DeviceReport, DeviceControl, Reading } from "./types";
import { again } from "./again";

// Frigate NVR HTTP API (docs.frigate.video, OpenAPI at docs/static/frigate-api.yaml): /api/config for each camera's
// settings as they are now, /api/stats for rates and storage, /api/events?in_progress=1 for what is being tracked, and
// PUT /api/camera/{name}/set/{feature} {"value": "ON" | "OFF" | number} to change a setting (no MQTT needed).
// Port 8971 needs a login (POST /api/login sets a JWT cookie); the internal port 5000 doesn't. Frigate runs on the
// local network, so everything here is local.
// Changes are pushed: Frigate's /ws WebSocket (frigate/comms/ws.py) sends every MQTT topic as {"topic", "payload"}:
// a setting turned on or off (<camera>/<feature>/state), objects tracked (events, camera_activity), stats each minute.
// Motion, the review status and each stream's status are only told there (docs/docs/integrations/mqtt.md), so they are kept.
// Pan, tilt, zoom and presets go the same way back: <camera>/ptz.

const sessions = ((globalThis as { __tiberiusFrigate?: Map<string, { cookie: string; expires: number }> }).__tiberiusFrigate ??= new Map());

type Res = { status: number; type: string; data: Buffer; cookie?: string };

function request(c: FrigateConfig, method: "GET" | "POST" | "PUT", path: string, body?: unknown, cookie?: string): Promise<Res> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const lib = c.https ? https : http;
  return again(() => new Promise((resolve, reject) => {
    const req = lib.request(`${c.https ? "https" : "http"}://${c.host}${path}`, {
      method,
      headers: { ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      timeout: 10_000,
      // Frigate's port 8971 serves its own self-signed certificate unless one is configured
      ...(c.https ? { rejectUnauthorized: false } : {}),
    }, res => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), data: Buffer.concat(chunks), cookie: res.headers["set-cookie"]?.[0]?.split(";")[0] }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`No answer from ${c.host} within 10 s`)));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  }), { repeat: method !== "POST" });
}

// The session cookie (name set in Frigate's auth config, frigate_token by default), kept until shortly before it ends
async function login(c: FrigateConfig, fresh = false): Promise<string | undefined> {
  if (!c.username) return undefined;
  // A changed password (edited integration) starts a new session
  const key = `${c.https}:${c.host}:${c.username}:${crypto.createHash("sha256").update(c.password).digest("hex")}`;
  const cached = sessions.get(key);
  if (!fresh && cached && cached.expires > Date.now()) return cached.cookie;
  const res = await request(c, "POST", "/api/login", { user: c.username, password: c.password });
  if (res.status === 404) return undefined;   // authentication is off in Frigate
  if (res.status === 401) throw new Error("Frigate: wrong username or password");
  if (res.status !== 200 || !res.cookie) throw new Error(`Frigate: login failed (HTTP ${res.status})`);
  sessions.set(key, { cookie: res.cookie, expires: Date.now() + 20 * 60_000 });
  return res.cookie;
}

async function call(c: FrigateConfig, method: "GET" | "PUT" | "POST", path: string, body?: unknown): Promise<Res> {
  let res = await request(c, method, path, body, await login(c));
  if (res.status === 401 && c.username) res = await request(c, method, path, body, await login(c, true));
  if (res.status === 401) throw new Error("Frigate: this port needs a login (enter the username and password, or use port 5000)");
  if (res.status === 403) throw new Error("Frigate: the user isn't allowed to do this (changing settings needs the admin role)");
  return res;
}

async function json<T>(c: FrigateConfig, path: string): Promise<T> {
  const res = await call(c, "GET", path);
  if (res.status !== 200) throw new Error(`Frigate: HTTP ${res.status} for ${path.split("?")[0]}`);
  try { return JSON.parse(res.data.toString("utf8")) as T; } catch { throw new Error("Frigate: the server didn't answer with JSON (is this Frigate's address and port?)"); }
}

type On = { enabled?: boolean; enabled_in_config?: boolean };
type Named = Record<string, (On & { friendly_name?: string }) | null>;
export interface CameraConfig {
  enabled?: boolean; friendly_name?: string; detect?: On & { width?: number; height?: number; fps?: number }; record?: On; snapshots?: On; notifications?: On;
  audio?: On & { listen?: string[] }; audio_transcription?: On & { live_enabled?: boolean }; birdseye?: On & { modes?: string[] };
  motion?: On & { improve_contrast?: boolean; threshold?: number; contour_area?: number; mask?: Named | string | string[] };
  review?: { alerts?: On; detections?: On; genai?: On };
  onvif?: { host?: string; autotracking?: On };
  objects?: { track?: string[]; genai?: On; mask?: Named | string | string[] };
  zones?: Named; face_recognition?: On; lpr?: On;
  ui?: { dashboard?: boolean };
}
interface Stats {
  cameras?: Record<string, { pid?: number; capture_pid?: number; ffmpeg_pid?: number; camera_fps?: number; process_fps?: number; skipped_fps?: number; detection_fps?: number; audio_dBFS?: number }>;
  detectors?: Record<string, { inference_speed?: number; temperature?: number; pid?: number }>;
  cpu_usages?: Record<string, { cpu?: string; mem?: string }>;   // by process id, and the whole server
  gpu_usages?: Record<string, Record<string, unknown>>;
  service?: { uptime?: number; version?: string; latest_version?: string; storage?: Record<string, { total?: number; used?: number }> };
}
export interface FrigateEvent { camera: string; label: string; sub_label?: string | [string, number] | null; zones?: string[]; data?: Record<string, unknown> }
interface Review { camera: string; severity: string; start_time: number | string; data?: { objects?: string[]; sub_labels?: string[]; zones?: string[]; audio?: string[] } }
interface Ptz { features?: string[]; presets?: string[] }
interface Usage { usage?: number; [key: string]: unknown }

// What hardly changes, or costs Frigate work: read every 10 minutes
interface Seldom { storage: Record<string, Usage>; ptz: Record<string, Ptz>; profiles: { profiles?: (string | { name?: string; friendly_name?: string })[]; active_profile?: string | null }; missed: DeviceReport["missed"] }
const SELDOM = 10 * 60_000;
const seldoms = shared("frigate seldom", () => new Map<string, { at: number; value: Promise<Seldom> }>());
function seldomOf(c: FrigateConfig, cameras: Record<string, CameraConfig>): Promise<Seldom> {
  const key = heardKey(c), kept = seldoms.get(key);
  if (kept && Date.now() - kept.at < SELDOM) return kept.value;
  const value = (async () => {
    const out: Seldom = { storage: {}, ptz: {}, profiles: {}, missed: [] };
    // An older Frigate doesn't have it (404): then there is nothing to miss
    const optional = async <T>(what: string, path: string, take: (v: T) => void) => {
      try { const res = await call(c, "GET", path); if (res.status === 200) take(JSON.parse(res.data.toString("utf8")) as T); else if (res.status !== 404) throw new Error(`Frigate: HTTP ${res.status}`); }
      catch (err) { out.missed.push({ what, why: describeError(err) }); }
    };
    await Promise.all([
      optional<Seldom["storage"]>("Recordings of each camera", "/api/recordings/storage", v => { out.storage = v ?? {}; }),
      optional<Seldom["profiles"]>("Profiles", "/api/profiles", v => { out.profiles = v ?? {}; }),
      ...Object.entries(cameras).filter(([, cam]) => cam.onvif?.host && cam.enabled !== false).map(([name]) => optional<Ptz>(`Pan, tilt and zoom of ${title(name)}`, `/api/${encodeURIComponent(name)}/ptz/info`, v => { out.ptz[name] = v ?? {}; })),
    ]);
    return out;
  })();
  seldoms.set(key, { at: Date.now(), value });
  return value;
}

// What only its WebSocket tells, by camera, while that is open
export interface Heard { motion?: boolean; review?: string; following?: boolean; streams: Record<string, string> }
const heardKey = (c: FrigateConfig) => `${c.https}:${c.host}`;
const heards = shared("frigate heard", () => new Map<string, Map<string, Heard>>());
export function hear(all: Map<string, Heard>, topic: string, payload: unknown) {
  const at = (camera: string) => { const h = all.get(camera) ?? { streams: {} }; all.set(camera, h); return h; };
  if (topic === "camera_activity") {
    let list: unknown = payload;
    try { if (typeof payload === "string") list = JSON.parse(payload); } catch { return; }
    for (const [camera, a] of Object.entries((list ?? {}) as Record<string, { motion?: unknown } | null>)) if (typeof a?.motion === "boolean") at(camera).motion = a.motion;
    return;
  }
  const [camera, what, role, ...more] = topic.split("/"), text = String(payload);
  if (more.length) return;
  if (what === "motion" && !role) at(camera).motion = text === "ON";
  else if (what === "review_status" && !role) at(camera).review = text;
  else if (what === "ptz_autotracker" && role === "active") at(camera).following = text === "ON";
  else if (what === "status" && role) at(camera).streams[role] = text;
}
const REVIEW: Record<string, string> = { NONE: "Nothing", DETECTION: "Detection", ALERT: "Alert" };
const STREAM: Record<string, string> = { online: "Running", offline: "Starting again", disabled: "Camera is off" };
const ROLES: Record<string, string> = { detect: "Detection stream", record: "Recording stream", record_sub: "Second recording stream", audio: "Sound stream" };

// Its addresses, logins, commands and drawn areas, and what Tiberius tells in its own way
const SETTINGS_NOISE = /^(name|ffmpeg|ffmpeg_cmds|onvif|live|ui|mqtt|webui_url|profiles|zones|timestamp_style|best_image_timeout)(\.|$)|(^|\.)(enabled_in_config|filters|raw_mask|mask|labelmap|color|\w*prompts?|num_threads|debug_\w+)(\.|$)/;
const EVENT_NOISE = /^(id|camera|label|thumbnail|start_time|end_time|has_\w+|plus_id|model_\w+|detector_type|false_positive|retain_indefinitely)$|^data\.(box|region|path_data|attributes|type)(\.|$)/;

// The settings a camera can switch, in the order shown: [feature for PUT, label, value now]
function switches(cam: CameraConfig): [string, string, boolean | undefined][] {
  return [
    ["enabled", "Camera", cam.enabled],
    ["detect", "Object detection", cam.detect?.enabled],
    ["motion", "Motion detection", cam.motion?.enabled],
    ["recordings", "Recording", cam.record?.enabled],
    ["snapshots", "Snapshots", cam.snapshots?.enabled],
    ["audio", "Audio detection", cam.audio?.enabled],
    ["review_alerts", "Alerts", cam.review?.alerts?.enabled],
    ["review_detections", "Detections", cam.review?.detections?.enabled],
    ["notifications", "Notifications", cam.notifications?.enabled],
    ["improve_contrast", "Improve contrast", cam.motion?.improve_contrast],
    ["ptz_autotracker", "Auto tracking", cam.onvif?.host ? cam.onvif.autotracking?.enabled : undefined],
    ["birdseye", "Birdseye", cam.birdseye?.enabled],
    // These three only turn on when Frigate's own settings have them
    ["object_descriptions", "Descriptions of objects", cam.objects?.genai?.enabled_in_config ? cam.objects.genai.enabled : undefined],
    ["review_descriptions", "Descriptions of alerts", cam.review?.genai?.enabled_in_config ? cam.review.genai.enabled : undefined],
    ["audio_transcription", "Live transcription", cam.audio_transcription?.enabled_in_config ? cam.audio_transcription.live_enabled : undefined],
    ...named("zone", "Zone", cam.zones), ...named("motion_mask", "Motion mask", cam.motion?.mask), ...named("object_mask", "Object mask", cam.objects?.mask),
  ];
}
// Zones and masks that can be switched: those with a name, on in Frigate's own settings (0.18 and later)
function named(feature: string, label: string, all: Named | string | string[] | undefined): [string, string, boolean | undefined][] {
  if (!all || typeof all !== "object" || Array.isArray(all)) return [];
  return Object.entries(all).filter(([, x]) => x?.enabled_in_config).map(([name, x]) => [`${feature}:${name}`, `${label} ${x!.friendly_name || title(name)}`, x!.enabled]);
}
const FEATURES = new Set(["enabled", "detect", "motion", "recordings", "snapshots", "audio", "review_alerts", "review_detections", "notifications", "improve_contrast", "ptz_autotracker", "birdseye", "object_descriptions", "review_descriptions", "audio_transcription"]);
const PARTS = /^(zone|motion_mask|object_mask):([^/]{1,100})$/;
const MODES = ["continuous", "motion", "all_objects", "alerts", "detections"];

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
const timeOf = (r: Review) => typeof r.start_time === "number" ? r.start_time * 1000 : new Date(r.start_time).getTime() || 0;
const prefixed = (what: string, list: DeviceReport["more"]) => list.map(x => ({ label: `${what}: ${x.label}`, value: x.value }));
const mib = (v: number) => v >= 1024 * 1024 ? `${Math.round(v / 1024 / 1024 * 10) / 10} TB` : v >= 1024 ? `${Math.round(v / 1024 * 10) / 10} GB` : `${Math.round(v)} MB`;
function duration(s: number) {
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

// The last day's alerts and detections, newest first; asked at most once a minute
const reviews = shared("frigate reviews", () => new Map<string, { at: number; value: Promise<Review[]> }>());
function reviewsOf(c: FrigateConfig): Promise<Review[]> {
  const key = heardKey(c), kept = reviews.get(key);
  if (kept && Date.now() - kept.at < 55_000) return kept.value;
  const value = json<Review[]>(c, "/api/review?limit=200");
  reviews.set(key, { at: Date.now(), value });
  return value;
}

export interface FrigateRead {
  host: string; config: { cameras?: Record<string, CameraConfig> }; stats: Stats | null; events: FrigateEvent[] | null; reviews: Review[] | null;
  seldom: Seldom; heard?: Map<string, Heard>; prefs: DateTimePrefs; missed: DeviceReport["missed"];
}
export async function listFrigateDevices(c: FrigateConfig): Promise<Device[]> {
  const missed: DeviceReport["missed"] = [];
  const problem = (what: string) => (err: unknown) => { missed.push({ what, why: err instanceof Error ? err.message : String(err) }); return null; };
  const [config, stats, events, reviews, prefs] = await Promise.all([
    json<FrigateRead["config"]>(c, "/api/config"),
    json<Stats>(c, "/api/stats").catch(problem("Rates, detectors and storage")),
    json<FrigateEvent[]>(c, "/api/events?in_progress=1&limit=200").catch(problem("Tracked objects")),
    reviewsOf(c).catch(problem("Last alert and detection")),
    getDateTimePrefs(),
  ]);
  const heard = heards.get(heardKey(c));
  if (!heard) missed.push({ what: "Motion, review status and streams", why: "Frigate only tells them live, and its live connection isn't open now" });
  return frigateDevices({ host: c.host, config, stats, events, reviews, seldom: await seldomOf(c, config.cameras ?? {}), heard, prefs, missed });
}

export function frigateDevices({ host, config, stats: readStats, events, reviews, seldom, heard, prefs, missed }: FrigateRead): Device[] {
  // Every statistic is read through tracked(): what isn't shown is listed on the camera's (or the server's) page
  const all = tracked(readStats ?? {} as Stats, { ignore: /^(cpu_usages|cameras)(\.|$)|(^|\.)(\w*pid|detection_start|last_updated|mount_type)$/ });
  const perCamera = new Map(Object.entries(readStats?.cameras ?? {}).map(([name, s]) => [name, tracked(s, { ignore: /pid$/ })]));
  const stats = all.value;
  const memOf = (pid?: number) => { const v = pid === undefined ? NaN : Number(readStats?.cpu_usages?.[String(pid)]?.mem); return Number.isFinite(v) ? `${Math.round(v * 10) / 10} %` : undefined; };
  const cpuOf = (pid?: number) => { const v = pid === undefined ? NaN : Number(readStats?.cpu_usages?.[String(pid)]?.cpu); return Number.isFinite(v) ? `${Math.round(v * 10) / 10} %` : undefined; };
  const diag = (key: string, label: string, value: string | undefined): Reading[] => value === undefined ? [] : [{ key, label, value, group: "diagnostic" }];
  const whole = readStats?.cpu_usages?.["frigate.full_system"];
  const ip = host.replace(/:\d+$/, "");
  const service = stats.service ?? {};
  const serverReadings: Reading[] = [
    ...diag("cpu", "CPU usage", whole?.cpu === undefined ? undefined : `${whole.cpu} %`),
    ...diag("memory", "Memory usage", whole?.mem === undefined ? undefined : `${whole.mem} %`),
    ...Object.entries(stats.gpu_usages ?? {}).flatMap(([name, u]) => [["gpu", "usage"], ["mem", "memory"], ["enc", "encoder"], ["dec", "decoder"], ["temp", "temperature"]].flatMap(([field, label]) => {
      const v = u[field];
      return diag(`gpu:${name}:${field}`, `${name} ${label}`, v === undefined || v === null || v === "" || v === "-%" ? undefined : field === "temp" ? `${v} °C` : `${String(v).replace("%", "").trim()} %`);
    })),
    ...Object.entries(stats.detectors ?? {}).flatMap(([name, d]) => [
      ...diag(`detector:${name}:cpu`, `${title(name)} CPU`, cpuOf(d.pid)),
      ...diag(`detector:${name}:temperature`, `${title(name)} temperature`, typeof d.temperature === "number" ? `${Math.round(d.temperature * 10) / 10} °C` : undefined),
    ]),
    ...(service.uptime !== undefined ? [{ key: "uptime", label: "Uptime", value: duration(service.uptime), group: "diagnostic" as const }] : []),
    ...Object.entries(stats.detectors ?? {}).map(([name, d]) => ({ key: `detector:${name}`, label: `${title(name)} inference`, value: `${d.inference_speed ?? "—"} ms`, group: "diagnostic" as const })),
    ...Object.entries(service.storage ?? {}).filter(([path, s]) => !path.startsWith("/dev/shm") && !path.startsWith("/tmp") && s.total).map(([path, s]) => ({
      key: `storage:${path}`, label: `${title(path.split("/").filter(Boolean).pop() ?? path)} storage`, value: `${Math.round(100 * (s.used ?? 0) / s.total!)} % of ${mib(s.total!)}`, group: "diagnostic" as const,
    })),
    ...(service.latest_version && service.version && !service.version.startsWith(service.latest_version) && service.latest_version !== "unknown"
      ? [{ key: "update", label: "Update", value: `${service.latest_version} available`, group: "diagnostic" as const, track: true }] : []),
  ];
  const profiles = (seldom.profiles.profiles ?? []).flatMap(p => { const value = typeof p === "string" ? p : p.name; return value ? [{ value, label: (typeof p === "string" ? "" : p.friendly_name) || title(value) }] : []; });
  const server: Device = {
    id: "server", name: "Frigate", model: service.version ? `Frigate ${service.version.split("-")[0]}` : "Frigate", kind: "other", online: true, ip,
    controls: [
      ...(profiles.length ? [{ type: "select" as const, key: "profile", label: "Profile", value: seldom.profiles.active_profile ?? "none", options: [{ value: "none", label: "None" }, ...profiles] }] : []),
      { type: "button", key: "sys:restart", label: "Restart" },
    ],
    readings: serverReadings,
    details: [{ label: "Address", value: host }, ...(service.version ? [{ label: "Version", value: service.version }] : []), { label: "Cameras", value: String(Object.keys(config.cameras ?? {}).length) }],
  };
  const cameras = Object.entries(config.cameras ?? {}).map(([name, raw]): Device => {
    const own = perCamera.get(name), s = own?.value, settings = tracked(raw, { ignore: SETTINGS_NOISE }), cam = settings.value;
    const told = heard?.get(name), ptz = seldom.ptz[name], can = new Set(ptz?.features ?? []), used = tracked(seldom.storage[name] ?? {}, { ignore: /usage_percent$/ }), more: DeviceReport["more"] = [];
    const controls: DeviceControl[] = switches(cam).filter(([, , on]) => typeof on === "boolean").map(([key, label, on]) => ({ type: "switch", key, label, on: on! }));
    if (typeof cam.motion?.threshold === "number") controls.push({ type: "number", key: "motion_threshold", label: "Motion threshold", value: cam.motion.threshold, min: 1, max: 255, step: 1 });
    if (typeof cam.motion?.contour_area === "number") controls.push({ type: "number", key: "motion_contour_area", label: "Motion contour area", value: cam.motion.contour_area, min: 1, max: 255, step: 1 });
    if (Array.isArray(raw.birdseye?.modes)) {
      const now = [...cam.birdseye!.modes!].join(",").toUpperCase() || "NONE";
      controls.push({ type: "select", key: "birdseye_modes", label: "In Birdseye", value: now, options: [...new Set(["NONE", ...MODES.map(m => m.toUpperCase()), now])].map(value => ({ value, label: value === "NONE" ? "Never" : value.split(",").map(v => title(v.toLowerCase())).join(", ") })) });
    }
    // Only for a camera that says it can move
    const move = (key: string, label: string) => controls.push({ type: "button", key, label });
    if (can.has("pt")) for (const [op, label] of [["Left", "Left"], ["Right", "Right"], ["Up", "Up"], ["Down", "Down"]]) move(`ptz:${op}`, label);
    if (can.has("zoom")) { move("ptz:ZoomInc", "Zoom in"); move("ptz:ZoomDec", "Zoom out"); }
    if (can.has("focus")) { move("ptz:FocusInc", "Focus in"); move("ptz:FocusDec", "Focus out"); }
    for (const p of ptz?.presets ?? []) move(`preset:${p}`, `Go to ${p}`);
    // What it is tracking now, per object it is set to track (Person 1, Car 0…)
    const tracks = [...cam.objects?.track ?? []];
    const now = events?.filter(e => e.camera === name);   // null: the list couldn't be read, which is not "nothing there"
    // Sounds it listens for, and anything else in view: only told, as speech comes and goes all day
    const others = [...new Set([...(cam.audio?.enabled ? cam.audio.listen ?? [] : []), ...(now ?? []).map(e => e.label)])].filter(l => !tracks.includes(l));
    const zones = Object.entries(raw.zones ?? {}), sub = (e: FrigateEvent) => Array.isArray(e.sub_label) ? e.sub_label[0] : e.sub_label ?? undefined;
    const known = [...new Set((now ?? []).flatMap(e => sub(e) ?? []))], plates = [...new Set((now ?? []).flatMap(e => typeof e.data?.recognized_license_plate === "string" ? e.data.recognized_license_plate : []))];
    const last = (severity: string) => {
      const x = reviews?.filter(r => r.camera === name && r.severity === severity).sort((a, b) => timeOf(b) - timeOf(a))[0];
      return !reviews ? undefined : !x ? "None in the last day" : [[...new Set([...x.data?.objects ?? [], ...x.data?.audio ?? []])].map(o => title(o.replace(/-verified$/, ""))).join(", "), ...(x.data?.sub_labels?.length ? [x.data.sub_labels.join(", ")] : []), formatRecent(new Date(timeOf(x)), prefs)].filter(Boolean).join(" · ");
    };
    const quietly = (key: string, label: string, value: string | undefined, extra: Partial<Reading> = {}): Reading[] => value === undefined ? [] : [{ key, label, value, group: "sensor", quiet: true, ...extra }];
    const readings: Reading[] = [
      ...tracks.map(label => ({ key: `object:${label}`, label: title(label), value: now ? String(now.filter(e => e.label === label).length) : "Unknown", group: "sensor" as const, track: !!now })),   // not known isn't a change
      ...others.flatMap(label => quietly(`object:${label}`, title(label), now ? String(now.filter(e => e.label === label).length) : "Unknown")),
      // Where an object has been since it is tracked: it may have left the zone again
      ...zones.flatMap(([zone, z]) => quietly(`zone:${zone}`, `In view, been in ${z?.friendly_name || title(zone)}`, now ? String(now.filter(e => e.zones?.includes(zone)).length) : undefined)),
      ...(known.length || cam.face_recognition?.enabled ? quietly("recognized", "Recognized", now ? known.join(", ") || "Nobody" : undefined, { track: true }) : []),
      ...(plates.length || cam.lpr?.enabled ? quietly("plate", "Number plate", now ? plates.join(", ") || "None" : undefined, { track: true }) : []),
      // Motion comes and goes with every leaf: shown and there for flows, not kept in the history
      ...quietly("motion", "Motion", told?.motion === undefined ? undefined : told.motion ? "Detected" : "Clear"),
      ...quietly("review", "Seen now", told?.review === undefined ? undefined : REVIEW[told.review] ?? told.review, { track: true, words: Object.values(REVIEW) }),
      ...quietly("last_alert", "Last alert", last("alert")),
      ...quietly("last_detection", "Last detection", last("detection")),
      ...diag("following", "Following an object", told?.following === undefined ? undefined : told.following ? "Yes" : "No"),
      ...Object.entries(told?.streams ?? {}).flatMap(([role, v]) => diag(`stream:${role}`, ROLES[role] ?? `${title(role)} stream`, STREAM[v] ?? v)),
      ...diag("recordings", "Recordings", typeof used.value.usage === "number" ? mib(used.value.usage) : undefined),
      ...(s?.camera_fps !== undefined ? [{ key: "camera_fps", label: "Camera rate", value: `${s.camera_fps} fps`, group: "diagnostic" as const }] : []),
      ...(s?.detection_fps !== undefined ? [{ key: "detection_fps", label: "Detection rate", value: `${s.detection_fps} fps`, group: "diagnostic" as const }] : []),
      ...(s?.skipped_fps !== undefined ? [{ key: "skipped_fps", label: "Skipped", value: `${s.skipped_fps} fps`, group: "diagnostic" as const }] : []),
      ...diag("process_fps", "Processed rate", s?.process_fps === undefined ? undefined : `${s.process_fps} fps`),
      ...diag("cpu:ffmpeg", "Video CPU", cpuOf(s?.ffmpeg_pid)),
      ...diag("cpu:capture", "Capture CPU", cpuOf(s?.capture_pid)),
      ...diag("cpu:detect", "Detection CPU", cpuOf(s?.pid)),
      ...diag("mem:ffmpeg", "Video memory", memOf(s?.ffmpeg_pid)),
      ...diag("mem:capture", "Capture memory", memOf(s?.capture_pid)),
      ...diag("mem:detect", "Detection memory", memOf(s?.pid)),
      ...(cam.audio?.enabled && s?.audio_dBFS !== undefined ? [{ key: "audio", label: "Sound level", value: `${Math.round(s.audio_dBFS)} dBFS`, group: "sensor" as const }] : []),
    ];
    // A camera Frigate can't read: enabled, but no frames coming in
    const online = cam.enabled === false || !s || (s.camera_fps ?? 0) > 0;
    (now ?? []).forEach((e, n) => {
      const about = tracked(e, { ignore: EVENT_NOISE }), score = about.value.data?.top_score ?? about.value.data?.score;
      void sub(about.value); void about.value.data?.recognized_license_plate; void about.value.data?.score;
      const left = [typeof score === "number" ? `sure ${Math.round(score * 100)} %` : "", ...about.left().map(x => `${x.label} ${x.value}`)].filter(Boolean).join(", ");
      if (left) more.push({ label: `Tracked now, ${n + 1}: ${title(e.label)}`, value: left });
    });
    const { width, height, fps } = cam.detect ?? {};
    return {
      id: name, name: cam.friendly_name || title(name), model: "Frigate camera", kind: "camera", online, ip, controls, readings, live: "mp4",
      details: [{ label: "Frigate name", value: name }, { label: "Server", value: host }, ...(tracks.length ? [{ label: "Tracks", value: tracks.map(title).join(", ") }] : []), ...(width && height ? [{ label: "Detects on", value: `${width}×${height}${fps ? `, ${fps} fps` : ""}` }] : [])],
      report: { more: [...own?.left() ?? [], ...more, ...prefixed("Recordings", used.left()), ...prefixed("Setting", settings.left())], missed: [...missed, ...seldom.missed, ...(ptz && !can.size ? [{ what: "Pan, tilt and zoom", why: "Frigate got no answer about them from the camera (ONVIF)" }] : [])] },
    };
  });
  server.report = { more: all.left(), missed: [...missed, ...seldom.missed] };
  return [server, ...cameras.sort((a, b) => a.name.localeCompare(b.name))];
}

export async function frigateAction(c: FrigateConfig, deviceId: string, key: string, value: unknown) {
  if (key === "sys:restart" && deviceId === "server") {
    const res = await call(c, "POST", "/api/restart");
    if (res.status !== 200) throw new Error(`Frigate: restart refused (HTTP ${res.status})`);
    return;
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(deviceId)) throw new Error("Unsupported action");
  const profile = key === "profile" && deviceId === "server", part = key.match(PARTS);
  const ptz = MOVES[key.replace(/^ptz:/, "")], preset = key.match(/^preset:(.{1,200})$/)?.[1];
  if (ptz || preset) return move(c, deviceId, ptz ?? `preset_${preset}`, !!ptz);
  let body: { value: string | number };
  if (profile && typeof value === "string" && value.length <= 100) body = { value };
  else if (key === "birdseye_modes" && typeof value === "string" && value.split(",").every(v => v === "NONE" || MODES.includes(v.toLowerCase()))) body = { value };
  else if ((FEATURES.has(key) || part) && typeof value === "boolean") body = { value: value ? "ON" : "OFF" };
  else if ((key === "motion_threshold" || key === "motion_contour_area") && typeof value === "number" && Number.isFinite(value)) body = { value: Math.round(Math.min(255, Math.max(1, value))) };
  else throw new Error("Unsupported action");
  const res = await call(c, "PUT", `/api/camera/${profile ? "*" : encodeURIComponent(deviceId)}/set/${part ? `${part[1]}/${encodeURIComponent(part[2])}` : key}`, body);
  if (profile) seldoms.delete(heardKey(c));
  if (res.status !== 200) {
    let message = "";
    try { message = (JSON.parse(res.data.toString("utf8")) as { message?: string }).message ?? ""; } catch { /* not JSON */ }
    throw new Error(`Frigate: ${message || `HTTP ${res.status}`}`);
  }
}

// Moves go over the WebSocket, as from Frigate's own page (frigate/comms/dispatcher.py, _on_ptz_command). A short one: the
// camera goes on until told to stop, so that is sent whatever happens
const MOVES: Record<string, string> = { Left: "MOVE_LEFT", Right: "MOVE_RIGHT", Up: "MOVE_UP", Down: "MOVE_DOWN", ZoomInc: "ZOOM_IN", ZoomDec: "ZOOM_OUT", FocusInc: "FOCUS_IN", FocusDec: "FOCUS_OUT" };
async function move(c: FrigateConfig, camera: string, payload: string, stop: boolean) {
  const cookie = await login(c);
  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(`${c.https ? "wss" : "ws"}://${c.host}/ws`, { headers: cookie ? { Cookie: cookie } : {}, handshakeTimeout: 10_000, rejectUnauthorized: false });
    const send = (text: string) => socket.send(JSON.stringify({ topic: `${camera}/ptz`, payload: text }));
    socket.on("error", err => { socket.terminate(); reject(new Error(`Frigate: the camera couldn't be moved (${describeError(err)})`)); });
    socket.on("close", () => resolve());
    socket.on("open", () => {
      send(payload);
      setTimeout(() => { if (stop && socket.readyState === WebSocket.OPEN) send("STOP"); socket.close(); setTimeout(() => socket.terminate(), 2_000).unref(); }, stop ? 600 : 100);
    });
  });
}

// A camera's latest frame (720 lines high: enough for any page)
export async function frigateSnapshot(c: FrigateConfig, camera: string): Promise<{ type: string; data: Buffer }> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(camera)) throw new Error("Unknown camera");
  const res = await call(c, "GET", `/api/${encodeURIComponent(camera)}/latest.jpg?height=720`);
  if (res.status !== 200 || !res.type.startsWith("image/")) throw new Error(`Frigate: no picture (HTTP ${res.status})`);
  return { type: res.type, data: res.data };
}

// Live video over the address Frigate itself is on, behind its login, as its own page plays it
// (docker/main/rootfs/usr/local/nginx/conf/nginx.conf): go2rtc's (/live/mse/api/ws) for a camera that has a stream there,
// in full quality; for any other, or one the browser can't play, Frigate's own (/live/jsmpeg), which every camera has.
const START = 15_000, BEHIND = 16 * 1024 * 1024;   // a camera's first key frame can take seconds; more unsent than this: the page isn't keeping up
type Live = { type: string; stream: Readable };
interface LiveConfig {
  cameras?: Record<string, { live?: { streams?: Record<string, string>; stream_name?: string }; ffmpeg?: { inputs?: { path?: string }[] } }>;
  go2rtc?: { streams?: Record<string, unknown> };
}

// The camera's go2rtc stream: the one its live settings name (0.15 and later: live.streams; before: live.stream_name), its own
// name, or the one it is recorded from. Frigate names a stream after the camera even when go2rtc has none
function go2rtcStream(config: LiveConfig, camera: string): string | undefined {
  const cam = config.cameras?.[camera], there = config.go2rtc?.streams ?? {};
  const inputs = (cam?.ffmpeg?.inputs ?? []).map(i => i.path?.match(/^rtsp:\/\/(?:127\.0\.0\.1|localhost):8554\/([^/?#]+)/)?.[1]);
  return [...Object.values(cam?.live?.streams ?? {}), cam?.live?.stream_name, camera, ...inputs].find(n => !!n && Object.hasOwn(there, n));
}

export async function frigateLive(c: FrigateConfig, camera: string, signal: AbortSignal, hevc: boolean): Promise<Live> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(camera)) throw new Error("Unknown camera");
  const name = go2rtcStream(await json<LiveConfig>(c, "/api/config"), camera), cookie = await login(c);
  signal.throwIfAborted();
  if (name) {
    try { return await go2rtcLive(c, name, cookie, signal, hevc); }
    catch (err) { if (signal.aborted) throw err; }   // Frigate's own then; if that fails too, its reason is told
  }
  return jsmpegLive(c, camera, cookie, signal);
}

const liveSocket = (c: FrigateConfig, path: string, cookie?: string) =>
  new WebSocket(`${c.https ? "wss" : "ws"}://${c.host}/live/${path}`, { headers: cookie ? { Cookie: cookie } : {}, handshakeTimeout: 10_000, rejectUnauthorized: false });
const refused = (err: Error) => /401|403/.test(err.message) ? "Frigate: the user isn't allowed to see this camera's live video" : `Frigate live: ${describeError(err)}`;

// The socket is asked for the picture alone, in a codec the browser plays; it answers with the type, then sends fragmented MP4
function go2rtcLive(c: FrigateConfig, name: string, cookie: string | undefined, signal: AbortSignal, hevc: boolean): Promise<Live> {
  return new Promise((resolve, reject) => {
    const socket = liveSocket(c, `mse/api/ws?src=${encodeURIComponent(name)}`, cookie);
    const stream = new PassThrough();
    let started = false, over = false;
    const end = (why: string) => { if (over) return; over = true; clearTimeout(slow); signal.removeEventListener("abort", left); socket.terminate(); if (started) stream.end(); else reject(new Error(why)); };
    const left = () => end("The page was closed");
    const slow = setTimeout(() => end(`Frigate: "${name}" sent no live video within ${START / 1000} s`), START);
    signal.addEventListener("abort", left);
    stream.on("close", left);
    stream.on("error", left);
    socket.on("open", () => socket.send(JSON.stringify({ type: "mse", value: ["avc1.640029", ...(hevc ? ["hvc1.1.6.L153.B0"] : [])].join() })));
    socket.on("error", err => end(refused(err)));
    socket.on("close", () => end("Frigate closed the live video"));
    socket.on("message", (data: Buffer, binary) => {
      if (binary) {
        if (!started || over) return;
        stream.write(data);
        if (stream.writableLength > BEHIND) end("");
        return;
      }
      let m: { type?: string; value?: string } = {};
      try { m = JSON.parse(data.toString()); } catch { return; }
      if (m.type === "error") end(`Frigate: "${name}" has no live video for this browser (${String(m.value ?? "").replace(/^mse: /, "")})`);
      if (m.type === "mse" && m.value && !started) { started = true; clearTimeout(slow); resolve({ type: m.value, stream }); }
    });
  });
}

// Frigate's own live video is MPEG-1 (what it detects on, 720 lines, about 5 pictures a second), which no browser plays:
// FFmpeg makes it H.264. Its clock says 25 a second whatever comes, so each picture has the time it arrived. A dark or still
// room is 8 KB a second: the smallest probesize, or FFmpeg waits for more than ever comes and shows nothing.
async function jsmpegLive(c: FrigateConfig, camera: string, cookie: string | undefined, signal: AbortSignal): Promise<Live> {
  const run = ffmpeg(["-use_wallclock_as_timestamps", "1", "-probesize", "32", "-analyzeduration", "0", "-fflags", "nobuffer", "-flags", "low_delay", "-f", "mpegts", "-i", "pipe:0"],
    ["-fps_mode", "passthrough", ...TO_H264, "-profile:v", "baseline", "-level", "4.0", "-f", "mp4", "-movflags", "empty_moov+default_base_moof+frag_every_frame", "-flush_packets", "1"]);
  const socket = liveSocket(c, `jsmpeg/${camera}`, cookie);
  let why = "", got = 0;
  const end = () => { signal.removeEventListener("abort", end); socket.terminate(); run.child.kill("SIGKILL"); };
  signal.addEventListener("abort", end);
  run.child.once("close", end);
  run.child.once("error", end);
  run.out.once("close", end);
  socket.on("error", err => { why ||= refused(err); end(); });
  socket.on("close", () => { why ||= "Frigate closed the live video"; end(); });
  socket.on("message", (data: Buffer) => { got += data.length; if (run.child.stdin!.writable) run.child.stdin!.write(data); if (run.child.stdin!.writableLength > BEHIND) end(); });
  try { await started(run, signal); }
  catch (err) {
    end();
    throw new Error(why || (got ? `Frigate live: "${camera}" could not be converted for the browser (${got} bytes received): ${describeError(err)}` : `Frigate: "${camera}" sent no live video (is the camera on in Frigate?)`));
  }
  return { type: 'video/mp4; codecs="avc1.42C028"', stream: run.out };
}

// Topics that say nothing about a camera's settings, what it tracks, or the server's state
const QUIET_TOPICS = /^(model_state|embeddings_reindex_progress|audio_transcription_state|birdseye_layout|notification_test|job_state|onConnect)$/;

// Frigate's pushes: while its WebSocket is open every camera is covered (not polled), and a change reads it again
export function watchFrigate(c: FrigateConfig, emit: PushEmit) {
  const socket = keepSocket({
    name: `Frigate ${c.host}`,
    url: async () => `${c.https ? "wss" : "ws"}://${c.host}/ws`,
    headers: async (): Promise<Record<string, string>> => { const cookie = await login(c); return cookie ? { Cookie: cookie } : {}; },
    insecure: c.https,
    onOpen: s => { heards.set(heardKey(c), new Map()); s.send({ topic: "onConnect", payload: "" }); emit.covers("all"); emit.changed(); },
    onMessage: data => {
      let topic = "", payload: unknown;
      try { const m = JSON.parse(data) as { topic?: unknown; payload?: unknown }; topic = String(m.topic ?? ""); payload = m.payload; } catch { return; }
      const heard = heards.get(heardKey(c));
      if (heard) hear(heard, topic, payload);
      if (topic === "profile/state") seldoms.delete(heardKey(c));
      if (topic && !QUIET_TOPICS.test(topic)) emit.changed();
    },
    onClose: () => { heards.delete(heardKey(c)); emit.covers([]); emit.changed(); },
  });
  return () => { socket.close(); heards.delete(heardKey(c)); };
}
