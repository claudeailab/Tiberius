import crypto from "crypto";
import https from "https";
import type { IncomingHttpHeaders } from "http";
import { like, type Column } from "drizzle-orm";
import { db } from "@/lib/db";
import { dashboards, device_areas, flows, scenes } from "@/lib/db/schema";
import { shared } from "@/lib/shared";
import type { PushEmit } from "./hub";
import { formatDateTime, type DateTimePrefs } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { tracked, type Tracked } from "./coverage";
import { keepSocket } from "./socket";
import type { Integration, UnifiConfig } from "./store";
import type { Device, DeviceControl, DeviceReport, Reading } from "./types";
import { again } from "./again";

// A UniFi console (Cloud Gateway, Dream Machine, Cloud Key: UniFi OS), signed in to with a username and password as its own
// page does. Asked what UniFi's own pages use: /proxy/network/api/s/<site>/… for the state, and its events WebSocket, which
// sends a device or a client whenever something about it changes. Sign-in and commands are those of aiounifi
// (github.com/Kane610/aiounifi).

type Json = Record<string, unknown>;
export interface UnifiState { devices: Map<string, Json>; clients: Map<string, Json>; users: Map<string, Json>; networks: Json[]; health: Json[]; seldom: Seldom; prefs: DateTimePrefs; missed: DeviceReport["missed"] }
const states = shared("unifi state", () => new Map<number, UnifiState>());

// What hardly changes: UniFi Network itself and the rules that can be turned on and off. An older console doesn't have them all
const RULES = {
  forward: { what: "Port forwards", label: "Port forward", v2: false, path: "rest/portforward" },
  rule: { what: "Traffic rules", label: "Traffic rule", v2: true, path: "trafficrules" },
  route: { what: "Traffic routes", label: "Traffic route", v2: true, path: "trafficroutes" },
  policy: { what: "Firewall policies", label: "Firewall", v2: true, path: "firewall-policies" },
} as const;
type Rule = keyof typeof RULES;
export interface Seldom { system: Json; rules: Partial<Record<Rule, Json[]>>; missed: DeviceReport["missed"] }

const num = (v: unknown) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined; };
const str = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : undefined;
const rows = (v: unknown) => Array.isArray(v) ? v as Json[] : [];
const base = (c: UnifiConfig) => `/proxy/network/api/s/${c.site}`;

interface Answer { status: number; headers: IncomingHttpHeaders; json: { data?: unknown; meta?: { msg?: string }; code?: string } | null }
function ask(c: UnifiConfig, method: "GET" | "POST" | "PUT", path: string, headers: Record<string, string>, body?: unknown): Promise<Answer> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return again(() => new Promise((resolve, reject) => {
    const req = https.request(`https://${c.host}${path}`, {
      method, timeout: 10_000, rejectUnauthorized: false,   // the console makes its own certificate
      headers: { ...headers, Accept: "application/json", ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}) },
    }, res => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("error", reject);
      res.on("end", () => {
        let json: Answer["json"] = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* a page, not the API */ }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, json });
      });
    });
    req.on("timeout", () => req.destroy(new Error(`No answer from ${c.host} within 10 s`)));
    req.on("error", reject);
    req.end(payload);
  }), { repeat: method !== "POST" });
}

// ── Signing in ──
// One session for everything asked of a console, made once however many ask at the same time. A refused sign-in isn't tried
// again for a while (with other words it is, at once): the console locks out whoever keeps trying.

interface Session { headers: Promise<Record<string, string>>; retry?: number }
const sessions = shared("unifi sessions", () => new Map<string, Session>());
const REFUSED = 5 * 60_000;
const sessionKey = (c: UnifiConfig) => `${c.host}:${c.username}:${crypto.createHash("sha256").update(c.password).digest("hex")}`;

async function signIn(c: UnifiConfig): Promise<Record<string, string>> {
  const r = await ask(c, "POST", "/api/auth/login", {}, { username: c.username, password: c.password, rememberMe: true });
  const no = (message: string) => Object.assign(new Error(message), { refused: true });
  if (r.status === 499) throw no("This account asks for a second code at every sign-in. Use a local account of the console instead (UniFi OS → Admins & Users → Restrict to local access only)");
  if (r.status === 429) throw no("The console has had too many sign-ins and refuses more for a while. Tiberius tries again in 5 minutes");
  if (r.status === 400 || r.status === 401 || r.status === 403) throw no("The console refused the username or password");
  const cookie = (r.headers["set-cookie"] ?? []).map(x => x.split(";")[0]).join("; ");
  if (r.status !== 200 || !cookie) throw new Error(r.status === 200 || r.status === 404 ? "That address isn't a UniFi console" : `UniFi sign-in: HTTP ${r.status}`);
  const csrf = r.headers["x-updated-csrf-token"] ?? r.headers["x-csrf-token"];
  return { Cookie: cookie, ...(csrf ? { "X-CSRF-Token": String(csrf) } : {}) };
}

// Saved in the form: tried at once, whatever the last try said
export const signInAgain = (c: UnifiConfig) => { sessions.delete(sessionKey(c)); };

// stale: the headers a request was just refused with
async function session(c: UnifiConfig, stale?: Record<string, string>): Promise<Record<string, string>> {
  if (c.apiKey) return { "X-API-KEY": c.apiKey };   // added with a key, before v0.1.213
  const key = sessionKey(c), kept = sessions.get(key);
  if (kept && !(kept.retry && Date.now() > kept.retry) && (!stale || await kept.headers !== stale)) return kept.headers;
  const now = sessions.get(key);
  if (now && now !== kept) return now.headers;   // another request signed in meanwhile
  const fresh: Session = { headers: signIn(c) };
  sessions.set(key, fresh);
  fresh.headers.catch(err => {
    if ((err as { refused?: boolean }).refused) fresh.retry = Date.now() + REFUSED;
    else if (sessions.get(key) === fresh) sessions.delete(key);
  });
  return fresh.headers;
}

async function signedIn(c: UnifiConfig, method: "GET" | "POST" | "PUT", address: string, body?: unknown): Promise<Answer> {
  let headers = await session(c), r = await ask(c, method, address, headers, body);
  if (r.status === 401 && !c.apiKey) { headers = await session(c, headers); r = await ask(c, method, address, headers, body); }   // the session ended
  const { status } = r, csrf = r.headers["x-updated-csrf-token"];
  if (csrf && headers["X-CSRF-Token"]) headers["X-CSRF-Token"] = String(csrf);
  if (status === 401) throw new Error(c.apiKey ? "The console refused the API key" : "The console ended the sign-in");
  if (status === 403) throw new Error("The account isn't allowed to do this: it must be an admin of UniFi Network");
  return r;
}

async function call(c: UnifiConfig, method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<Json[]> {
  const { status, json } = await signedIn(c, method, `${base(c)}/${path}`, body);
  if (json?.meta?.msg === "api.err.NoSiteContext") throw new Error(`There is no site "${c.site}" on this console`);
  if (status !== 200 || !Array.isArray(json?.data)) throw new Error(json?.meta?.msg ? `UniFi: ${json.meta.msg.replace(/^api\.err\./, "")}` : status === 200 || status === 404 ? "That address isn't a UniFi console" : `UniFi: HTTP ${status}`);
  return json.data as Json[];
}

// The newer part of its API answers with the list itself
async function callV2(c: UnifiConfig, method: "GET" | "PUT", path: string, body?: unknown): Promise<Json[]> {
  const { status, json } = await signedIn(c, method, `/proxy/network/v2/api/site/${c.site}/${path}`, body);
  if (status === 404) throw new Error("This console doesn't have them");
  if (status < 200 || status > 299) throw new Error(`UniFi: ${(json as { message?: string } | null)?.message ?? `HTTP ${status}`}`);
  return rows(json);
}
const rulesOf = (c: UnifiConfig, kind: Rule) => (RULES[kind].v2 ? callV2 : call)(c, "GET", RULES[kind].path);

const SELDOM = 10 * 60_000;
const seldoms = shared("unifi seldom", () => new Map<number, { at: number; value: Promise<Seldom> }>());
function seldomOf(id: number, c: UnifiConfig): Promise<Seldom> {
  const kept = seldoms.get(id);
  if (kept && Date.now() - kept.at < SELDOM) return kept.value;
  const value = (async () => {
    const out: Seldom = { system: {}, rules: {}, missed: [] };
    const optional = (what: string, read: Promise<void>) => read.catch((err: Error) => { out.missed.push({ what, why: err.message }); });
    await Promise.all([
      optional("UniFi Network", call(c, "GET", "stat/sysinfo").then(([x]) => { out.system = x ?? {}; })),
      ...(Object.keys(RULES) as Rule[]).map(kind => optional(RULES[kind].what, rulesOf(c, kind).then(list => { out.rules[kind] = list; }))),
    ]);
    return out;
  })();
  seldoms.set(id, { at: Date.now(), value });
  return value;
}

// ── What it all says ──

const STATES: Record<number, string> = { 0: "Offline", 1: "Connected", 2: "Waiting for adoption", 4: "Updating", 5: "Applying settings", 6: "Not answering", 7: "Adopting", 9: "Adoption failed", 10: "Isolated", 11: "Isolated" };
const BANDS: Record<string, string> = { ng: "2.4 GHz", na: "5 GHz", "6e": "6 GHz", ad: "60 GHz" };
const speed = (mbit: number) => mbit >= 1000 ? `${mbit / 1000} Gbps` : `${mbit} Mbps`;
const rate = (bytes: number) => `${Math.round(bytes * 8 / 1e4) / 100} Mbps`;
const duration = (s: number) => s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor(s % 86400 / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`;
const round = (v: unknown, digits = 1) => { const n = num(v); return n === undefined ? undefined : Math.round(n * 10 ** digits) / 10 ** digits; };
const unit = (v: unknown, name: string, digits = 1) => { const n = round(v, digits); return n === undefined ? undefined : `${n} ${name}`; };
const yes = (v: unknown) => typeof v === "boolean" ? v ? "Yes" : "No" : undefined;
type Row = DeviceReport["more"][number];
const row = (label: string, value: string | undefined): Row[] => value === undefined ? [] : [{ label, value }];
// What is left of one port, radio, network…: one line, as a switch can have fifty ports with forty values each
const rest = (label: string, t: Tracked<Json>): Row[] => row(label, t.left().map(x => `${x.label} ${x.value}`).join(", ") || undefined);
const isGateway = (d: Json) => /^(ugw|udm|uxg|ucg)/.test(String(d.type));

// Counters since the start, ids, and what the parts below tell in their own way
const DEVICE_NOISE = /^(_id|site_id|adopt|cfgversion|config_|connect_request|known_cfg|license|setup_|syslog|two_phase|provisioned|x_|inform|discovered|stat\.|uplink_table|network_table|vap_table|ethernet|lldp|dhcp|wan\d|last_|start_|anomal|port_table|port_overrides|radio_table|scan_radio|outlet_(table|overrides)|shortcuts|fw|hw_|has_|hide_|bytes|tx_bytes|rx_bytes|uptime_stats|reported_networks|geo|speedtest|ssh_session)/;
const PORT_NOISE = /(^|\.)(_id|\w+_id|x_\w+)$|^(mac_table|lldp_table|port_delta|\w+_caps|(rx|tx)_(bytes(-r)?|packets|broadcast|multicast)|bytes-r|attr_\w+)(\.|$)|psk/;

// The internet, the rules and UniFi Network itself: on the gateway's page, or the Wi-Fi networks' where there is no gateway
function networkReport(s: UnifiState) {
  const readings: Reading[] = [], more: Row[] = [], health = new Map(s.health.map(h => [String(h.subsystem), tracked(h, { ignore: /^(subsystem|gw_|uptime_stats)|(rx|tx)_bytes/ })]));
  const of = (name: string) => health.get(name)?.value ?? {};
  const www = of("www"), wan = of("wan"), diag = (key: string, label: string, value: string | undefined, track = false) => { if (value !== undefined) readings.push({ key, label, value, group: "diagnostic", track }); };
  const { system } = s.seldom, tested = num(www.speedtest_lastrun);
  diag("isp", "Internet provider", str(wan.isp_name) ?? str(www.isp_name) ?? str(wan.isp_organization));
  diag("wan_ip", "Internet address", str(wan.wan_ip));
  diag("drops", "Connection drops", num(www.drops)?.toString());
  if (num(www.speedtest_ping)) diag("speedtest_ping", "Speed test, ping", unit(www.speedtest_ping, "ms"));
  if (tested) diag("speedtest_at", "Speed test, last", formatDateTime(new Date(tested * 1000), s.prefs));
  diag("network_version", "UniFi Network version", str(system.version));
  diag("network_update", "UniFi Network", typeof system.update_available === "boolean" ? system.update_available ? "Update available" : "Up to date" : undefined, true);
  more.push(
    ...row("Wired clients", num(of("lan").num_user)?.toString()), ...row("Wi-Fi clients", num(of("wlan").num_user)?.toString()), ...row("Guests on Wi-Fi", num(of("wlan").num_guest)?.toString()),
    ...row("VPN clients connected", num(of("vpn").remote_user_num_active)?.toString()),
    ...row("UniFi OS version", str(system.console_display_version)), ...row("UniFi Network before the last update", str(system.previous_version)), ...row("UniFi Network, automatic backup", yes(system.autobackup)),
  );
  return { readings, www, wan, more: () => [...more, ...[...health].flatMap(([name, t]) => rest(({ www: "Internet, more", wan: "WAN, more", lan: "Wired network, more", wlan: "Wi-Fi, more", vpn: "VPN, more" } as Record<string, string>)[name] ?? name, t))] };
}

const ruleName = (kind: Rule, x: Json) => str(kind === "forward" || kind === "policy" ? x.name : x.description);
// Turned on and off as UniFi's own page does. Its built-in firewall policies can't be changed
function ruleControls(rules: Seldom["rules"]): DeviceControl[] {
  return (Object.keys(RULES) as Rule[]).flatMap(kind => (rules[kind] ?? []).filter(x => str(x._id) && typeof x.enabled === "boolean" && x.predefined !== true && (kind !== "policy" || ruleName(kind, x)))
    .map(x => ({ type: "switch" as const, key: `set:${kind}:${x._id}`, label: `${RULES[kind].label}: ${ruleName(kind, x) ?? "no name"}`, on: x.enabled === true })));
}

export function networkDevice(raw: Json, s: UnifiState): Device {
  const t = tracked(raw, { ignore: DEVICE_NOISE }), d = t.value;
  const controls: DeviceControl[] = [], readings: Reading[] = [], more: Row[] = [];
  const say = (key: string, label: string, value: string | undefined, extra: Partial<Reading> = {}) => { if (value !== undefined) readings.push({ key, label, value, group: "sensor", ...extra }); };
  const diag = (key: string, label: string, value: string | undefined, track = false) => say(key, label, value, { group: "diagnostic", track });
  const percent = (v: unknown) => num(v) === undefined ? undefined : `${Math.round(num(v)!)} %`;
  const state = num(d.state) ?? 0, online = state !== 0 && state !== 6, gateway = isGateway(d), stats = (d["system-stats"] ?? {}) as Json;

  say("state", "State", STATES[state] ?? "Unknown", { track: true, quiet: true, words: [...new Set(Object.values(STATES))] });
  if (gateway) {
    const net = networkReport(s), { www, wan } = net, test = (raw["speedtest-status"] ?? {}) as Json;
    if (www.status !== undefined) say("internet", "Internet", www.status === "ok" ? "Connected" : "Not connected", { track: true, quiet: true });
    if (num(www.latency)) say("latency", "Latency", `${num(www.latency)} ms`);
    if (num(wan["rx_bytes-r"]) !== undefined) say("download", "Download", rate(num(wan["rx_bytes-r"])!));
    if (num(wan["tx_bytes-r"]) !== undefined) say("upload", "Upload", rate(num(wan["tx_bytes-r"])!));
    // While a test runs the device's own result is empty
    const down = num(www.xput_down) || num(test.xput_download), up = num(www.xput_up) || num(test.xput_upload);
    if (down) diag("speedtest_down", "Speed test, download", `${Math.round(down)} Mbps`);
    if (up) diag("speedtest_up", "Speed test, upload", `${Math.round(up)} Mbps`);
    if (num(www.uptime)) diag("internet_uptime", "Internet uptime", duration(num(www.uptime)!));
    readings.push(...net.readings);
    more.push(...net.more());
    controls.push(...ruleControls(s.seldom.rules));
    // Each internet line: whether it is up, and how it answers
    for (const [key, value] of Object.entries(raw).filter(([k, v]) => /^wan\d$/.test(k) && v && typeof v === "object")) {
      const w = tracked(value as Json, { ignore: /(rx|tx)_(bytes|packets|multicast)|_caps$/ }), name = `WAN ${key.slice(3)}`;
      if (w.value.enable !== false && typeof w.value.up === "boolean") diag(key, name, w.value.up ? "Connected" : "Not connected", true);
      more.push(...rest(`${name}, more`, w));
    }
    for (const [key, value] of Object.entries((raw.uptime_stats ?? {}) as Json)) {
      if (!value || typeof value !== "object") continue;
      const w = tracked(value as Json, { ignore: /^(alerting_)?monitors/ }), name = key === "WAN" ? "WAN 1" : key.replace(/^WAN(?=\d)/, "WAN ");
      diag(`${key}:availability`, `${name} availability`, unit(w.value.availability, "%"));
      diag(`${key}:latency`, `${name} average latency`, unit(w.value.latency_average, "ms"));
      for (const m of rows((value as Json).monitors)) if (str(m.target)) {
        diag(`${key}:latency:${m.target}`, `${name} latency to ${m.target}`, unit(m.latency_average, "ms"));
        more.push(...row(`${name} availability to ${m.target}`, unit(m.availability, "%")));
      }
      if (num(w.value.uptime)) more.push(...row(`${name} uptime`, duration(num(w.value.uptime)!)));
      more.push(...rest(`${name} monitoring, more`, w));
    }
  }
  if (num(d.num_sta) !== undefined) say("clients", "Clients", String(num(d.num_sta)));
  more.push(...row("Guests connected", num(d["guest-num_sta"])?.toString()));
  diag("cpu", "CPU usage", percent(stats.cpu));
  diag("memory", "Memory usage", percent(stats.mem));
  const temperatures = rows(d.temperatures).filter(x => num(x.value));
  if (temperatures.length) for (const x of temperatures) diag(`temperature:${x.name}`, `${x.name} temperature`, `${Math.round(num(x.value)! * 10) / 10} °C`);
  else if (d.has_temperature === true && num(d.general_temperature)) diag("temperature", "Device temperature", `${num(d.general_temperature)} °C`);
  if (num(d.total_max_power)) diag("poe_budget", "PoE power available", `${num(d.total_max_power)} W`);
  if (num(d.uptime)) diag("uptime", "Uptime", duration(num(d.uptime)!));
  if (state) diag("firmware", "Firmware", state === 4 ? "Updating…" : d.upgradable === true ? `Update available${str(d.upgrade_to_firmware) ? `: ${d.upgrade_to_firmware}` : ""}` : "Up to date", true);

  // An access point's radios. Its settings and its state are two lists
  const radioSettings = new Map(rows(raw.radio_table).map(r => [String(r.name ?? r.radio), r]));
  for (const x of rows(raw.radio_table_stats)) {
    const own = tracked({ ...radioSettings.get(String(x.name ?? x.radio)), ...x } as Json, { ignore: /(^|\.)(_id|\w+_id|\w+_caps|name|ast_\w+)$|(rx|tx)_packets/ }), r = own.value;
    const band = BANDS[String(r.radio)] ?? String(r.radio);
    if (num(r.channel)) diag(`radio:${r.radio}:channel`, `${band} channel`, String(r.channel));
    diag(`radio:${r.radio}:busy`, `${band} channel use`, percent(r.cu_total));
    if (num(r.num_sta) !== undefined) diag(`radio:${r.radio}:clients`, `${band} clients`, String(r.num_sta));
    if (num(r.tx_power)) diag(`radio:${r.radio}:power`, `${band} transmit power`, `${num(r.tx_power)} dBm`);
    if (num(r.ht)) diag(`radio:${r.radio}:width`, `${band} channel width`, `${num(r.ht)} MHz`);
    if ((num(r.satisfaction) ?? -1) >= 0) diag(`radio:${r.radio}:experience`, `${band} experience`, percent(r.satisfaction));   // -1: nobody is on it
    more.push(...rest(`${band} radio, more`, own));
  }
  // A switch's ports: what is plugged in, and the power it gets
  let poe = 0;
  for (const x of rows(raw.port_table)) {
    const own = tracked(x, { ignore: PORT_NOISE }), p = own.value;
    const n = num(p.port_idx), name = str(p.name) ?? `Port ${n}`;
    if (!n) continue;
    diag(`port:${n}`, name, p.up === true ? num(p.speed) ? speed(num(p.speed)!) : "Connected" : "Not connected", true);
    if (p.up === true && num(x["rx_bytes-r"]) !== undefined && num(x["tx_bytes-r"]) !== undefined) more.push(...row(`${name} traffic`, `in ${rate(num(x["rx_bytes-r"])!)}, out ${rate(num(x["tx_bytes-r"])!)}`));
    if (p.port_poe === true) {
      const watts = num(p.poe_power) ?? 0;
      poe += watts;
      controls.push({ type: "switch", key: `set:poe:${n}`, label: `${name} power (PoE)`, on: p.poe_mode !== "off" });
      if (p.poe_mode !== "off" && watts > 0) {
        say(`poe:${n}`, `${name} power`, `${Math.round(watts * 10) / 10} W`);
        controls.push({ type: "button", key: `sys:cycle:${n}`, label: `Restart what is on ${name}` });
        more.push(...row(`${name} PoE`, [str(p.poe_class), unit(p.poe_voltage, "V"), unit(p.poe_current, "mA")].filter(Boolean).join(", ") || undefined));
      }
    }
    more.push(...rest(`${name}, more`, own));
  }
  // The outlets of a power strip or a smart plug. Some only measure, and can't be switched
  const outlets = rows(raw.outlet_table).filter(o => num(o.index)), switched = outlets.filter(o => o.has_relay !== false);
  for (const x of outlets) {
    const own = tracked(x, { ignore: /_caps$/ }), o = own.value, name = str(o.name) ?? `Outlet ${o.index}`;
    if (o.has_relay !== false) controls.push({ type: "switch", key: `switch:outlet:${o.index}`, label: name, on: o.relay_state === true });
    if (num(o.outlet_power) !== undefined) say(`outlet:${o.index}`, `${name} power`, `${Math.round(num(o.outlet_power)! * 10) / 10} W`);
    diag(`outlet:${o.index}:voltage`, `${name} voltage`, unit(o.outlet_voltage, "V"));
    diag(`outlet:${o.index}:current`, `${name} current`, unit(o.outlet_current, "A", 2));
    diag(`outlet:${o.index}:factor`, `${name} power factor`, round(o.outlet_power_factor, 2)?.toString());
    more.push(...rest(`${name}, more`, own));
  }
  say("outlets_power", "Power of all outlets", unit(d.outlet_ac_power_consumption, "W"));
  diag("outlets_budget", "Power available to outlets", unit(d.outlet_ac_power_budget, "W"));
  // A UPS
  const ups = (d.vbms_table ?? {}) as Json, pool = (ups.battpool ?? {}) as Json;
  diag("ups:source", "Power source", typeof ups.is_battery_mode === "boolean" ? ups.is_battery_mode ? "Battery" : "Mains" : undefined, true);
  say("ups:battery", "Battery", percent(pool.batteryLevel));
  if (num(pool.timeToRemain)) say("ups:runtime", "Battery lasts", duration(num(pool.timeToRemain)!));
  diag("ups:charging", "Battery charging", yes(pool.ischarging));
  say("ups:power", "Output power", unit(pool.device_total_power_output, "W"));
  diag("ups:budget", "Output power available", unit(pool.device_total_power_budget, "W"));
  diag("ups:current", "Output current", unit(pool.device_output_current, "A", 2));
  diag("ups:voltage", "Output voltage", unit(pool.device_output_voltage, "V"));
  diag("ups:input", "Input voltage", unit(pool.device_input_voltage, "V"));
  diag("ups:bypass", "Bypass voltage", unit(pool.device_bypass_voltage, "V"));
  diag("ups:factor", "Output power factor", round(pool.device_total_power_factor, 2)?.toString());

  if (str(d.led_override)) controls.push({ type: "select", key: "set:led", label: "Status light", value: String(d.led_override), options: [{ value: "default", label: "As the site" }, { value: "on", label: "On" }, { value: "off", label: "Off" }] });
  controls.push({ type: "switch", key: "set:locate", label: "Blink to find it", on: d.locating === true });
  controls.push({ type: "button", key: "sys:restart", label: "Restart" });
  if (d.upgradable === true) controls.push({ type: "button", key: "sys:update", label: "Update firmware" });

  const model = str(d.model_name) ?? str(d.shortname) ?? str(d.model), uplink = (d.uplink ?? {}) as Json;
  const details = [["Model", model], ["Address", str(d.ip)], ["MAC", str(d.mac)], ["Firmware", str(d.version)], ["Serial number", str(d.serial)], ["Connected to", str(uplink.uplink_device_name)]].flatMap(([label, value]) => value ? [{ label: label!, value }] : []);
  return { id: String(raw.mac), name: str(d.name) ?? model ?? "UniFi device", model: model ? `UniFi ${model}` : "UniFi", kind: switched.length ? "plug" : "network", online, ip: str(d.ip), via: "local", ...(poe ? { power: Math.round(poe * 10) / 10 } : {}), controls, readings, details, report: { more: [...more, ...t.left()], missed: gateway ? [...s.missed, ...s.seldom.missed] : s.missed } };
}

// Every Wi-Fi network, each on or off. "set:" keeps them off cards and out of "turn this area off"
export function wifiDevice(s: UnifiState): Device[] {
  if (!s.networks.length) return [];
  const net = [...s.devices.values()].some(isGateway) ? null : networkReport(s);
  const about = s.networks.map(n => {
    // Its passwords (x_…, the private keys) are never looked at
    const own = tracked(n, { ignore: /(^|\.)(_id|\w+_ids?|x_\w+)(\.|$)|psk|preshared|radius|hotspot|^(bc_filter|minrate|schedule_with|dtim|wep|group_rekey)/ }), w = own.value, name = str(w.name) ?? "Wi-Fi";
    const security = w.security === "open" ? "Open" : w.security === "wpaeap" ? "Enterprise" : w.security === "wpapsk" ? `${w.wpa3_support === true ? "WPA3" : str(w.wpa_mode)?.toUpperCase() ?? "WPA"}, password` : str(w.security);
    void w.enabled;
    return { more: [...row(`${name} security`, security), ...row(`${name} for guests`, yes(w.is_guest)), ...row(`${name} hidden`, yes(n.hide_ssid)), ...rest(`${name}, more`, own)] };
  });
  return [{
    id: "wifi", name: "Wi-Fi networks", model: "UniFi Network", kind: "network", online: true, via: "local",
    controls: s.networks.map(n => ({ type: "switch" as const, key: `set:wlan:${n._id}`, label: str(n.name) ?? "Wi-Fi", on: n.enabled !== false })),
    readings: [...s.networks.map(n => ({ key: `clients:${n._id}`, label: `${str(n.name) ?? "Wi-Fi"} clients`, value: String([...s.clients.values()].filter(c => c.is_wired !== true && c.essid === n.name).length), group: "sensor" as const })), ...(net?.readings ?? [])],
    details: [{ label: "Networks", value: String(s.networks.length) }],
    report: { more: [...about.flatMap(x => x.more), ...(net?.more() ?? [])], missed: net ? [...s.missed, ...s.seldom.missed] : s.missed },
  }];
}

const CLIENT_NOISE = /^(_|\w*_ids?$|x_|dev_|os_|fingerprint|last_|latest_|assoc_time|disconnect_|first_seen|eagerly|noted|score|anomalies|bytes|tx_retries|wifi_tx|hostname_source|(wired-)?(rx|tx)_(bytes|packets)|bssid|ap_mac|sw_mac|gw_mac|radio_name|idletime|duration)/;
// A phone, a computer, a thing: connected or not, which its Network reading says. One that is away isn't a fault, so none counts as offline.
// Its traffic is in the report, not a reading: with hundreds of clients it would be news every few seconds
export function clientDevice(mac: string, s: UnifiState): Device {
  const now = s.clients.get(mac), user = s.users.get(mac) ?? {}, t = tracked({ ...user, ...now } as Json, { ignore: CLIENT_NOISE }), about = t.value, blocked = user.blocked === true || now?.blocked === true;
  const wired = about.is_wired === true, place = now && s.devices.get(String(wired ? now.sw_mac : now.ap_mac)), where = str(place?.name);
  const readings: Reading[] = [{ key: "network", label: "Network", value: blocked ? "Blocked" : now ? "Connected" : "Not connected", group: "sensor", track: true, quiet: true, words: ["Connected", "Not connected", "Blocked"] }];
  if (where) readings.push({ key: "where", label: "Connected to", value: wired && num(about.sw_port) ? `${where}, port ${num(about.sw_port)}` : where, group: "sensor" });
  const last = now ? undefined : num(user.last_seen);
  const first = num(user.first_seen) ?? num(now?.first_seen), traffic = (way: "rx" | "tx") => num(now?.[`${wired ? "wired-" : ""}${way}_bytes-r`]), link = (v: unknown) => num(v) ? speed(Math.round(num(v)! / 1000)) : undefined;
  const more = [
    ...(!now ? [] : [
      ["Signal", unit(about.signal, "dBm")], ["Band", BANDS[String(about.radio)]], ["Channel", num(about.channel)?.toString()], ["Connected for", num(about.uptime) === undefined ? undefined : duration(num(about.uptime)!)],
      ["Wi-Fi network", str(now.essid)], ["Experience", unit(about.satisfaction, "%")], ["Link speed", num(about.wired_rate_mbps) ? speed(num(about.wired_rate_mbps)!) : undefined],
      ["Link speed, receiving", link(about.rx_rate)], ["Link speed, sending", link(about.tx_rate)],
      ["Traffic, received", traffic("rx") === undefined ? undefined : rate(traffic("rx")!)], ["Traffic, sent", traffic("tx") === undefined ? undefined : rate(traffic("tx")!)],
    ] as const),
    ["Guest", yes(about.is_guest)], ["First seen", first ? formatDateTime(new Date(first * 1000), s.prefs) : undefined],
  ].flatMap(([label, value]) => value ? [{ label: label!, value }] : []);
  return {
    id: `client-${mac}`, name: str(about.name) ?? str(about.hostname) ?? str(about.oui) ?? mac, model: str(about.dev_name) ?? str(about.oui) ?? "Network client", kind: "network", online: true, ip: str(now && about.ip) ?? str(about.last_ip), via: "local", ...(last ? { seen: new Date(last * 1000).toISOString() } : {}),
    controls: [{ type: "switch", key: "set:allowed", label: "Allowed on the network", on: !blocked }, ...(now && !wired ? [{ type: "button" as const, key: "sys:reconnect", label: "Reconnect" }] : [])],
    readings, details: [["MAC", mac], ["Maker", str(about.oui)], ["Connection", now ? wired ? "Cable" : "Wi-Fi" : undefined]].flatMap(([label, value]) => value ? [{ label: label!, value }] : []), report: { more: [...more, ...t.left()], missed: s.missed.filter(x => /clients/i.test(x.what)) },
  };
}

// Everything on the network now or in the last month. Longer gone: only what is blocked (to be allowed again) and what a flow,
// a scene, a dashboard or an area uses, so that a phone back from a long trip still starts its flow; the rest leaves by itself
const inUse = shared("unifi clients in use", () => ({ at: 0, ids: new Set<string>() }));
async function clientsInUse(): Promise<Set<string>> {
  if (Date.now() - inUse.at < 5 * 60_000) return inUse.ids;
  const has = (c: Column) => like(c, "%client-%");
  const texts = (await Promise.all([
    db.select({ v: flows.graph }).from(flows).where(has(flows.graph)), db.select({ v: scenes.actions }).from(scenes).where(has(scenes.actions)),
    db.select({ v: dashboards.layout }).from(dashboards).where(has(dashboards.layout)), db.select({ v: device_areas.deviceId }).from(device_areas).where(has(device_areas.deviceId)),
  ])).flat();
  inUse.ids = new Set(texts.flatMap(t => t.v.match(/client-[0-9a-f:]{17}/g) ?? []));
  inUse.at = Date.now();
  return inUse.ids;
}
const MONTH = 30 * 86400;
async function clientsOf(s: UnifiState): Promise<string[]> {
  const now = Date.now() / 1000, used = await clientsInUse();
  return [...new Set([...s.clients.keys(), ...[...s.users].filter(([mac, u]) => u.blocked === true || used.has(`client-${mac}`) || now - (num(u.last_seen) ?? 0) < MONTH).map(([mac]) => mac)])];
}

interface Read { devices: Json[]; clients: Json[] | null; users: Json[] | null; networks: Json[] | null; health: Json[] | null }
// A list of clients that couldn't be read (null) says nothing about who is connected: the last one stands. Without one the
// whole read fails, and the hub keeps every device as it was; else everybody would leave, and flows would start
export function stateOf(was: UnifiState | undefined, read: Read, about: Pick<UnifiState, "seldom" | "prefs" | "missed">): UnifiState {
  const byMac = (list: Json[]) => new Map(list.filter(x => x.mac).map(x => [String(x.mac), x]));
  const clients = read.clients ? byMac(read.clients) : was?.clients;
  if (!clients) throw new Error(`Who is connected couldn't be read: ${about.missed.find(x => x.what === "Clients")?.why ?? "no answer"}`);
  return { ...about, devices: byMac(read.devices), clients, users: read.users ? byMac(read.users) : was?.users ?? new Map(), networks: read.networks ?? [], health: read.health ?? [] };
}

export async function listUnifiDevices(i: Integration, c: UnifiConfig): Promise<Device[]> {
  const missed: DeviceReport["missed"] = [];
  const optional = (what: string, path: string) => call(c, "GET", path).catch((err: Error) => { missed.push({ what, why: err.message }); return null; });
  const [devices, clients, networks, health, users, prefs] = await Promise.all([call(c, "GET", "stat/device"), optional("Clients", "stat/sta"), optional("Wi-Fi networks", "rest/wlanconf"), optional("Internet", "stat/health"), optional("Known clients", "rest/user"), getDateTimePrefs()]);
  const s = stateOf(states.get(i.id), { devices, clients, networks, health, users }, { missed, prefs, seldom: await seldomOf(i.id, c) });
  states.set(i.id, s);
  const order = (d: Device) => isGateway(s.devices.get(d.id) ?? {}) ? 0 : 1;
  return [
    ...[...s.devices.values()].map(d => networkDevice(d, s)).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name)),
    ...wifiDevice(s),
    ...(await clientsOf(s)).map(mac => clientDevice(mac, s)).sort((a, b) => a.name.localeCompare(b.name)),
  ];
}

// The console's own events: a device or a client as it is now. What is gone (a phone that left) is only seen by reading,
// so its devices are read now and then all the same (POLL in hub.ts)
export function watchUnifi(i: Integration, c: UnifiConfig, emit: PushEmit) {
  const socket = keepSocket({
    name: `UniFi ${c.host}`,
    url: async () => `wss://${c.host}/proxy/network/wss/s/${c.site}/events?clients=v2`,
    headers: () => session(c),
    insecure: true,
    onMessage: text => {
      const s = states.get(i.id);
      let m: { meta?: { message?: string }; data?: unknown };
      try { m = JSON.parse(text); } catch { return; }
      const about = String(m.meta?.message ?? "");
      // Its log says at once who left ("EVT_WU_Disconnected")
      if (/^(wlanconf|user):/.test(about) || (about === "events" && /disconnected/i.test(text))) { emit.changed(); return; }
      if (!s || (about !== "device:sync" && about !== "sta:sync")) return;
      const into = about === "device:sync" ? s.devices : s.clients, told = rows(m.data).filter(x => x.mac), fresh = told.some(x => !into.has(String(x.mac)));
      for (const x of told) into.set(String(x.mac), { ...into.get(String(x.mac)), ...x });
      if (fresh) emit.changed();
      else if (about === "device:sync") emit.devices(told.map(x => networkDevice(into.get(String(x.mac))!, s)));
      else emit.devices(told.map(x => clientDevice(String(x.mac), s)));
    },
  });
  return () => socket.close();
}
export const forgetUnifi = (id: number) => { states.delete(id); seldoms.delete(id); };

export async function unifiAction(i: Integration, c: UnifiConfig, deviceId: string, key: string, value: unknown) {
  if (deviceId === "wifi") {
    const id = key.match(/^set:wlan:([0-9a-f]{24})$/)?.[1];
    if (!id || typeof value !== "boolean") throw new Error("Unsupported action");
    await call(c, "PUT", `rest/wlanconf/${id}`, { enabled: value });
    return;
  }
  if (deviceId.startsWith("client-")) {
    const mac = deviceId.slice(7), cmd = key === "sys:reconnect" ? "kick-sta" : key === "set:allowed" && typeof value === "boolean" ? value ? "unblock-sta" : "block-sta" : null;
    if (!cmd || !/^[0-9a-f:]{17}$/.test(mac)) throw new Error("Unsupported action");
    await call(c, "POST", "cmd/stamgr", { cmd, mac });
    return;
  }
  const [d] = (await call(c, "GET", "stat/device")).filter(x => x.mac === deviceId);
  if (!d) throw new Error("The console doesn't know this device any more");
  const [, kind, ruleId] = key.match(/^set:(forward|rule|route|policy):([\w-]+)$/) ?? [];
  if (kind && isGateway(d) && typeof value === "boolean") {
    // The whole rule is sent back, as it is now, with this one changed
    const { v2, path } = RULES[kind as Rule], rule = (await rulesOf(c, kind as Rule)).find(x => x._id === ruleId);
    if (!rule || rule.predefined === true) throw new Error("The console doesn't have this rule any more");
    try { await (v2 ? callV2 : call)(c, "PUT", `${path}/${ruleId}`, { ...rule, enabled: value }); }
    finally { seldoms.delete(i.id); }
    return;
  }
  const mac = deviceId, [, what, port] = key.match(/^(?:set|sys|switch):(\w+)(?::(\d+))?$/) ?? [], n = Number(port);
  if (what === "restart") await call(c, "POST", "cmd/devmgr", { cmd: "restart", mac, reboot_type: "soft" });
  else if (what === "update") await call(c, "POST", "cmd/devmgr", { cmd: "upgrade", mac });
  else if (what === "locate" && typeof value === "boolean") await call(c, "POST", "cmd/devmgr", { cmd: value ? "set-locate" : "unset-locate", mac });
  else if (what === "led" && ["default", "on", "off"].includes(String(value))) await call(c, "PUT", `rest/device/${d._id}`, { led_override: value });
  else if (what === "cycle" && n) await call(c, "POST", "cmd/devmgr", { cmd: "power-cycle", mac, port_idx: n });
  else if (what === "poe" && n && typeof value === "boolean") {
    // The device's own port settings are sent back whole, with this one changed
    const row = rows(d.port_table).find(p => num(p.port_idx) === n), overrides = rows(d.port_overrides).map(o => ({ ...o })), own = overrides.find(o => num(o.port_idx) === n), mode = value ? "auto" : "off";
    if (!row) throw new Error("There is no such port");
    if (own) own.poe_mode = mode;
    else overrides.push({ port_idx: n, poe_mode: mode, ...(row.portconf_id ? { portconf_id: row.portconf_id } : {}) });
    await call(c, "PUT", `rest/device/${d._id}`, { port_overrides: overrides });
  } else if (what === "outlet" && n && typeof value === "boolean") {
    const row = rows(d.outlet_table).find(o => num(o.index) === n), overrides = rows(d.outlet_overrides).map(o => ({ ...o })), own = overrides.find(o => num(o.index) === n);
    if (!row) throw new Error("There is no such outlet");
    if (own) own.relay_state = value; else overrides.push({ index: n, name: row.name ?? "", relay_state: value });
    await call(c, "PUT", `rest/device/${d._id}`, { outlet_overrides: overrides });
  } else throw new Error("Unsupported action");
}
