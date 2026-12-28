import assert from "node:assert/strict";
import { test } from "node:test";
import { streamAbout } from "@/lib/integrations/rtsp";
import { clientDevice, networkDevice, stateOf, wifiDevice, type UnifiState } from "@/lib/integrations/unifi";
import { DEFAULT_DATETIME } from "@/lib/datetime";
import type { Device } from "@/lib/integrations/types";

const phone = { mac: "02:00:00:00:00:01", hostname: "phone", essid: "Home", radio: "na", signal: -52, "rx_bytes-r": 125_000, "tx_bytes-r": 250_000, vlan: 20, is_wired: false };
const about = { seldom: { system: {}, rules: {}, missed: [] }, prefs: DEFAULT_DATETIME, missed: [] };
const read = { devices: [], clients: [phone], users: [], networks: [], health: [] };
const state = (more: Partial<UnifiState> = {}): UnifiState => ({ ...stateOf(undefined, read, about), ...more });
const reading = (d: Device, key: string) => d.readings.find(r => r.key === key)?.value;
const more = (d: Device, label: string) => d.report!.more.find(r => r.label === label)?.value;

test("a list of clients that couldn't be read doesn't disconnect anybody", () => {
  const missed = [{ what: "Clients", why: "UniFi: HTTP 500" }];
  const next = stateOf(state(), { ...read, clients: null }, { ...about, missed }), d = clientDevice(phone.mac, next);
  assert.equal(reading(d, "network"), "Connected");
  assert.deepEqual(d.report!.missed, missed);
  assert.throws(() => stateOf(undefined, { ...read, clients: null }, { ...about, missed }), /HTTP 500/);
  assert.equal(reading(clientDevice(phone.mac, stateOf(state(), { ...read, clients: [] }, about)), "network"), "Not connected");
});

test("a client's traffic, network and the rest are on its page", () => {
  const d = clientDevice(phone.mac, state());
  assert.equal(more(d, "Traffic, received"), "1 Mbps");
  assert.equal(more(d, "Wi-Fi network"), "Home");
  assert.equal(more(d, "Vlan"), "20");
  assert.equal(new Set(d.report!.more.map(r => r.label)).size, d.report!.more.length);
});

test("a gateway tells its internet lines, ports and rules", () => {
  const d = networkDevice({
    mac: "02:00:00:00:00:02", type: "udm", state: 1, wan1: { up: true, ip: "192.0.2.9" },
    uptime_stats: { WAN: { availability: 99.5, latency_average: 7, monitors: [{ target: "dns.example", latency_average: 9, availability: 100 }] } },
    port_table: [{ port_idx: 1, name: "Port 1", up: true, speed: 1000, full_duplex: true, rx_errors: 3, "rx_bytes-r": 125_000, "tx_bytes-r": 0, rx_bytes: 99 }],
    x_authkey: "hidden",
  }, state({
    health: [{ subsystem: "wan", isp_name: "Example ISP", wan_ip: "192.0.2.9" }, { subsystem: "www", status: "ok", latency: 5, speedtest_ping: 6 }],
    seldom: { system: { version: "9.0.0", update_available: true }, missed: [], rules: { forward: [{ _id: "a1", name: "Game", enabled: false }], policy: [{ _id: "b1", name: "Built in", predefined: true, enabled: true }] } },
  }));
  assert.deepEqual(["isp", "wan1", "WAN:availability", "WAN:latency:dns.example", "speedtest_ping", "network_update"].map(k => reading(d, k)), ["Example ISP", "Connected", "99.5 %", "9 ms", "6 ms", "Update available"]);
  assert.deepEqual(d.controls.filter(c => /^set:(forward|policy)/.test(c.key)), [{ type: "switch", key: "set:forward:a1", label: "Port forward: Game", on: false }]);
  assert.equal(more(d, "Port 1 traffic"), "in 1 Mbps, out 0 Mbps");
  assert.equal(more(d, "Port 1, more"), "Full duplex Yes, Rx errors 3");
  assert.ok(!JSON.stringify(d).includes("hidden"));
});

test("an outlet that only measures is shown, without a switch", () => {
  const d = networkDevice({ mac: "02:00:00:00:00:03", type: "usw", state: 1, outlet_ac_power_consumption: "42.5", outlet_table: [{ index: 1, name: "Rack", has_relay: false, outlet_power: "12.3", outlet_voltage: "230.1", outlet_current: "0.05" }] }, state());
  assert.equal(reading(d, "outlet:1"), "12.3 W");
  assert.equal(reading(d, "outlet:1:voltage"), "230.1 V");
  assert.equal(reading(d, "outlets_power"), "42.5 W");
  assert.ok(!d.controls.some(c => c.key === "switch:outlet:1"));
});

test("a UPS tells its battery", () => {
  const d = networkDevice({ mac: "02:00:00:00:00:04", type: "ups", state: 1, vbms_table: { is_battery_mode: true, battpool: { batteryLevel: 80, timeToRemain: 3720 } } }, state());
  assert.deepEqual(["ups:source", "ups:battery", "ups:runtime"].map(k => reading(d, k)), ["Battery", "80 %", "1 h 2 min"]);
});

test("a Wi-Fi network's security is shown and its password never", () => {
  const [d] = wifiDevice(state({ networks: [{ _id: "c1", name: "Home", enabled: true, security: "wpapsk", wpa_mode: "wpa2", x_passphrase: "hidden", sae_psk: [{ psk: "hidden" }], private_preshared_keys: [{ password: "hidden", networkconf_id: "hidden" }] }] }));
  assert.equal(more(d, "Home security"), "WPA2, password");
  assert.ok(!JSON.stringify(d).includes("hidden"));
});

test("what a camera says about its stream", () => {
  const sdp = ["v=0", "s=Garden", "m=video 0 RTP/AVP 96", "a=rtpmap:96 H264/90000", "a=framerate:15.0", "a=fmtp:96 packetization-mode=1;sprop-parameter-sets=Z2QAKKzZQHgCJ+XARAAAAwAEAAADACg8YMZY,aMuMsg==",
    "m=audio 0 RTP/AVP 8", "m=application 0 RTP/AVP 107", "a=rtpmap:107 vnd.onvif.metadata/90000", ""].join("\r\n");
  const a = streamAbout(sdp, "Camera 1.0")!;
  assert.deepEqual([a.codec, a.size, a.fps, a.sound], ["H264", "1920×1080", "15 fps", "G.711 A-law, 8 kHz"]);
  assert.deepEqual(a.more.map(r => r.label), ["Stream name", "Camera's server", "Also sends"]);
  assert.equal(streamAbout("v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H265/90000\r\na=fmtp:96 sprop-sps=QgEBAWAAAAMAkAAAAwAAAwA/oAUSAXHJJllZpJMrwFoCAAADAAIAAAMAChA=")!.size, "642×362");
  assert.equal(streamAbout("v=0\r\nm=audio 0 RTP/AVP 0\r\n"), null);
  assert.equal(streamAbout("v=0\r\nm=video 0 RTP/AVP 26\r\n")!.codec, "JPEG");
});
