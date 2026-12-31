// Shared by the server and the pages (no Node imports here): the platforms Tiberius connects to, how each one signs
// in, and the device shape every provider returns.

import type { AcAbout } from "./ac";
import type { AirSetup } from "./infrared/types";

export type ProviderKey = "shelly" | "tuya" | "reolink" | "frigate" | "rtsp" | "roborock" | "broadlink" | "esphome" | "matter" | "mqtt" | "unifi" | "spotify" | "homepod" | "weather" | "smsto" | "rest" | VoiceProvider | "companion" | AiProvider;
// AI services: a sign-in and a model, no devices (ai.ts)
export type AiProvider = "anthropic" | "openai" | "deepseek";
// What each one is called once it answers, and where what it uses is shown
export const AI_MAKERS: Record<AiProvider, { name: string; usage: string }> = {
  anthropic: { name: "Claude", usage: "https://claude.ai/settings/usage" },
  openai: { name: "ChatGPT", usage: "https://chatgpt.com/settings/usage" },
  deepseek: { name: "DeepSeek", usage: "https://platform.deepseek.com/usage" },
};
export const ANY_AI = "Anthropic, OpenAI or DeepSeek";   // what to connect, wherever an AI is needed
export const isAi = (p: ProviderKey): p is AiProvider => p in AI_MAKERS;
// Ears and a voice for them (speech.ts)
export type VoiceProvider = "openai-voice" | "elevenlabs";
export const isVoice = (p: ProviderKey): p is VoiceProvider => p === "openai-voice" || p === "elevenlabs";
// No devices to list, poll or keep: an AI, its ears and voice, text messages, or buttons that control the others'
export type Deviceless = AiProvider | VoiceProvider | "companion" | "smsto";
export const isDeviceless = (p: ProviderKey): p is Deviceless => isAi(p) || isVoice(p) || p === "companion" || p === "smsto";
// How a service without devices is reached: the AIs, voices and text messages are their makers' clouds; Companion runs at home
export const viaOf = (p: Deviceless): "local" | "cloud" => p === "companion" ? "local" : "cloud";
export interface AiModel { value: string; label: string; efforts?: string[]; blind?: boolean }   // efforts: how much it may think, of EFFORTS. blind: it can't see pictures
export const EFFORTS: Record<string, string> = { none: "No thinking", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Maximum" };
// The plan, and how much of each of its limits is used (0-100) until when. credits: what is left to pay with (DeepSeek: all there is)
export interface AiUsage { plan?: string; workspace?: string; credits?: string; limits: { label: string; used: number; resets?: string }[] }
export interface AiChoice { id: number; provider: AiProvider; name: string; account?: string; model: string }   // one that can be used now
// Where an account can be chosen for itself; without a choice the default one is used. Voice is chosen with its model (Speech.ais)
export const AI_PLACES = { chat: "Chat", flow: "Flows", scene: "Scenes", dashboard: "Dashboards", floorplan: "Floorplans" } as const;
export type AiPlace = keyof typeof AI_PLACES;
// Its name, and whose account it is when there are several of the same maker
export const aiName = (a: AiChoice, all: AiChoice[]) => a.account && a.account !== a.name && all.some(b => b.id !== a.id && b.provider === a.provider) ? `${a.name} · ${a.account}` : a.name;
export type IntegrationStatus = "pending" | "connected" | "error";

// What another one of an integration is. With one, its card opens it; with several they are listed on /integrations/<provider>.
// Those not here hold everything themselves: their devices are added one by one, or there is only one
export const ANOTHER: Partial<Record<ProviderKey, string>> = {
  anthropic: "Account", openai: "Account", deepseek: "Account", shelly: "Account", tuya: "Account", roborock: "Account", spotify: "Account",
  reolink: "Device", frigate: "Server", unifi: "Console", mqtt: "Broker", rest: "Service",
};
export const countOfThem = (p: ProviderKey, n: number) => `${n} ${(ANOTHER[p] ?? "Account").toLowerCase()}${n === 1 ? "" : "s"}`;

// The filters of the Add Integration window
export const PROVIDER_GROUPS = ["Devices", "Cameras", "Network", "Music", "Weather", "Messages & Web", "AI"] as const;

export interface ProviderInfo {
  key: ProviderKey;
  label: string;
  description: string;
  group: typeof PROVIDER_GROUPS[number];
  short: string;       // on its tile in the Add Integration window: a few words, one line
  // How it connects: OAuth (sign in on the platform), an API key from the platform, or the device on the local network
  methods: { key: string; label: string }[];
}

export const PROVIDERS: ProviderInfo[] = [
  {
    key: "shelly",
    label: "Shelly",
    description: "Relays, plugs, dimmers and covers in a Shelly Cloud account.",
    group: "Devices",
    short: "Relays, plugs, blinds",
    methods: [
      { key: "oauth", label: "Sign in with Shelly" },
      { key: "key", label: "Cloud key" },
    ],
  },
  {
    key: "tuya",
    label: "Tuya",
    description: "Smart Life and Tuya Smart devices, through a Tuya cloud project.",
    group: "Devices",
    short: "Smart Life devices",
    methods: [
      { key: "api", label: "Cloud project" },
    ],
  },
  {
    key: "companion",
    label: "Bitfocus Companion",
    description: "Stream Deck buttons for your devices, scenes and flows, which light up with their state.",
    group: "Devices",
    short: "Stream Deck buttons",
    methods: [
      { key: "token", label: "Access token" },
    ],
  },
  {
    key: "broadlink",
    label: "Broadlink",
    description: "Broadlink smart plugs, BG Electrical outlets and IR remotes (RM), on the local network.",
    group: "Devices",
    short: "Outlets, remotes",
    methods: [
      { key: "local", label: "Device address" },
    ],
  },
  {
    key: "roborock",
    label: "Roborock",
    description: "Roborock vacuums: cleaning, suction, mop, consumables; on the local network where they answer.",
    group: "Devices",
    short: "Vacuums",
    methods: [
      { key: "code", label: "Roborock account" },
    ],
  },
  {
    key: "esphome",
    label: "ESPHome",
    description: "Devices with ESPHome on the local network, each by its address. A speaker with a microphone is also a voice for Tiberius.",
    group: "Devices",
    short: "Speakers, own devices",
    methods: [
      { key: "local", label: "Device address" },
    ],
  },
  {
    key: "matter",
    label: "Matter",
    description: "Matter devices of any maker, on Wi-Fi, a cable or Thread. Each is added to Apple Home first, then here with the code the Home app gives, and works in both.",
    group: "Devices",
    short: "Any maker, Thread too",
    methods: [
      { key: "code", label: "Pairing codes" },
    ],
  },
  {
    key: "mqtt",
    label: "MQTT",
    description: "Everything that announces itself on your MQTT broker: Zigbee2MQTT, ESPHome and more. Flows can wait for messages and send them.",
    group: "Devices",
    short: "Your MQTT broker",
    methods: [
      { key: "broker", label: "MQTT broker" },
    ],
  },
  {
    key: "reolink",
    label: "Reolink",
    description: "Reolink cameras and NVRs: live video, lights, alerts, pan and tilt.",
    group: "Cameras",
    short: "Cameras, recorders",
    methods: [
      { key: "local", label: "Camera or NVR" },
    ],
  },
  {
    key: "frigate",
    label: "Frigate",
    description: "Frigate NVR cameras: live video, what each camera is tracking, detection and recording on or off.",
    group: "Cameras",
    short: "Camera server",
    methods: [
      { key: "local", label: "Frigate server" },
    ],
  },
  {
    key: "rtsp",
    label: "Camera",
    description: "Any camera with an RTSP address: its live video straight from the camera, without a camera server.",
    group: "Cameras",
    short: "Any maker, by address",
    methods: [
      { key: "local", label: "Stream address" },
    ],
  },
  {
    key: "unifi",
    label: "UniFi",
    description: "A UniFi console: its internet, access points, switches and their PoE ports, Wi-Fi networks, and every phone, computer and TV on the network.",
    group: "Network",
    short: "Wi-Fi, switches",
    methods: [
      { key: "local", label: "UniFi console" },
    ],
  },
  {
    key: "spotify",
    label: "Spotify",
    description: "What plays on your Spotify account and where: play, pause, skip, volume, shuffle and repeat, on any Spotify Connect device.",
    group: "Music",
    short: "Music, everywhere",
    methods: [
      { key: "oauth", label: "Your Spotify app" },
    ],
  },
  {
    key: "homepod",
    label: "Apple HomePod",
    description: "HomePods on the local network: what plays, all its controls, sounds, and Spotify through the Spotify app.",
    group: "Music",
    short: "Speakers",
    methods: [
      { key: "local", label: "On the network" },
    ],
  },
  {
    key: "weather",
    label: "Weather",
    description: "The weather, rain, sunrise and sunset at your Home zone, from Open-Meteo. No account needed.",
    group: "Weather",
    short: "Forecast, rain, sun",
    methods: [
      { key: "home", label: "At Home" },
    ],
  },
  {
    key: "smsto",
    label: "SMS.to",
    description: "Text messages (SMS) to any phone, from your flows, by asking or by hand. Paid by use.",
    group: "Messages & Web",
    short: "Text messages",
    methods: [
      { key: "key", label: "API key" },
      { key: "client", label: "Client ID and secret" },
    ],
  },
  {
    key: "rest",
    label: "REST",
    description: "Web requests (HTTP or HTTPS) to a service or device with an API. Each one becomes a button for flows, scenes, dashboards and voice.",
    group: "Messages & Web",
    short: "Web requests",
    methods: [
      { key: "none", label: "No sign-in" },
      { key: "token", label: "Token" },
      { key: "login", label: "Username and password" },
      { key: "header", label: "Header" },
    ],
  },
  {
    key: "anthropic",
    label: "Anthropic",
    description: "Claude, with the usage included in your Claude plan. Builds flows, scenes, dashboards and floorplans by asking.",
    group: "AI",
    short: "Claude",
    methods: [
      { key: "oauth", label: "Claude plan" },
    ],
  },
  {
    key: "openai",
    label: "OpenAI",
    description: "ChatGPT, with the usage included in your ChatGPT plan. Builds flows, scenes, dashboards and floorplans by asking. With a paid plan you can also talk with it.",
    group: "AI",
    short: "ChatGPT and its voice",
    methods: [
      { key: "oauth", label: "ChatGPT plan" },
    ],
  },
  {
    key: "deepseek",
    label: "DeepSeek",
    description: "DeepSeek, with a key of your own. Builds flows, scenes, dashboards and floorplans by asking. Paid by use, at a low price.",
    group: "AI",
    short: "AI, paid by use",
    methods: [
      { key: "key", label: "API key" },
    ],
  },
  {
    key: "openai-voice",
    label: "OpenAI Voice",
    description: "Talk with Tiberius as with ChatGPT: it answers at once, and you can interrupt it. A connected AI does the thinking. Paid by use. You can also talk with a paid ChatGPT plan (OpenAI) or ElevenLabs.",
    group: "AI",
    short: "Voice, paid by use",
    methods: [
      { key: "key", label: "API key" },
    ],
  },
  {
    key: "elevenlabs",
    label: "ElevenLabs",
    description: "See your words as you say them, and hear the answer. A connected AI does the thinking. A free account is enough. You can also talk with a paid ChatGPT plan (OpenAI) or OpenAI Voice.",
    group: "AI",
    short: "Voice, free to start",
    methods: [
      { key: "key", label: "API key" },
    ],
  },
];

// "http://10.0.0.5:443/" → "10.0.0.5:443": the stored form of an address typed by hand
export function normalizeHost(host: string) {
  return host.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

// Its devices are added one by one: on its page, and on its device's page when it has just one
export const addsDevices = (p: ProviderKey) => p === "matter" || p === "rtsp" || p === "esphome";

// A camera's stream address as it is typed or pasted, its login apart: "rtsp://alex:pa@ss@192.0.2.20/live". A password
// may have any sign in it, so the login ends at the last @; what follows a # is for other programs (go2rtc)
export function splitStream(text: string): { url: string; username: string; password: string } {
  const [, scheme = "rtsp", rest] = text.trim().match(/^(?:(rtsps?):\/\/)?(.*)$/i)!;
  const at = rest.lastIndexOf("@"), login = at < 0 ? "" : rest.slice(0, at), colon = login.indexOf(":");
  const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  return {
    url: `${scheme.toLowerCase()}://${rest.slice(at + 1).replace(/#.*$/, "")}`,
    username: plain(colon < 0 ? login : login.slice(0, colon)), password: plain(colon < 0 ? "" : login.slice(colon + 1)),
  };
}

export function providerInfo(key: string): ProviderInfo | undefined {
  return PROVIDERS.find(p => p.key === key);
}

// The languages that can be chosen, all heard and spoken; "": found out from what is said
export const SPOKEN = ["en", "ar", "bg", "zh", "hr", "cs", "da", "nl", "fil", "fi", "fr", "de", "el", "hi", "hu", "id", "it", "ja", "ko", "ms", "no", "pl", "pt", "ro", "ru", "sk", "es", "sv", "ta", "tr", "uk", "vi"] as const;
export interface SpeechUsage { used: number; of: number; renews?: string; plan?: string; problem?: string; voices?: { used: number; of: number } }   // ElevenLabs: credits and when they start again; voices: places for voices
// Seconds a conversation listens while nobody speaks: at first what an Echo Dot does by itself
export const PATIENCE = 15;
export const PATIENCES = [15, 30, 60, 120, 300, 600];
export const patienceName = (s: number) => s < 60 ? `${s} seconds` : `${s / 60} minute${s === 60 ? "" : "s"}`;

// What its page offers. ais: every model that can think, "4:opus"; thinks: the one that does now
export interface Speech { voices: { value: string; label: string; sample: boolean }[]; usage: SpeechUsage | null; ais: { value: string; label: string }[]; thinks: string | null; plan: number | null }   // plan: the OpenAI integration whose plan holds the conversations

// Tuya data centres: the one the app account was created in
export const TUYA_REGIONS = [
  { key: "eu", label: "Central Europe", host: "openapi.tuyaeu.com" },
  { key: "eu-w", label: "Western Europe", host: "openapi-weaz.tuyaeu.com" },
  { key: "us", label: "Western America", host: "openapi.tuyaus.com" },
  { key: "us-e", label: "Eastern America", host: "openapi-ueaz.tuyaus.com" },
  { key: "in", label: "India", host: "openapi.tuyain.com" },
  { key: "sg", label: "Singapore", host: "openapi-sg.iotbing.com" },
  { key: "cn", label: "China", host: "openapi.tuyacn.com" },
] as const;

// Power in W below 1 kW, kW above; energy in kWh
const round = (v: number, digits: number) => String(Math.round(v * 10 ** digits) / 10 ** digits);
export function formatPower(w: number) { return Math.abs(w) >= 1000 ? `${round(w / 1000, 2)} kW` : `${round(w, 1)} W`; }
export function formatEnergy(wh: number) { return `${round(wh / 1000, wh >= 100_000 ? 0 : 2)} kWh`; }

// What a device can be told to do: turn something on or off, press a button, pick one of a set of options
export type DeviceControl =
  | { type: "switch"; key: string; label: string; on: boolean; part?: "relay" | "light"; named?: true }
  | { type: "button"; key: string; label: string }
  | { type: "select"; key: string; label: string; value: string; options: { value: string; label: string }[]; speakers?: SpeakerSet }
  | { type: "number"; key: string; label: string; value: number | null; min: number; max: number; step: number; unit?: string; scale?: number };
// part: a relay or lamp of its own, whatever the device around it is (a wall display, a camera, a sensor): every integration says
// so of those it knows, and partsOf() does the rest. named: its label is the name people gave it, enough without the device's
// number: value, min, max and step are what the device takes; shown ÷ 10^scale (Tuya: 235 with scale 1 is 23.5)

// A value the device reports (power, temperature, Wi-Fi signal…), already in words with its unit.
// group: sensor (what it measures) or diagnostic (about the device itself); track: a state worth a history entry
// when it changes (an input, a door, an update), not a measurement that moves all the time
// quiet: a state that never asks for attention (a blind being open is not a door left open)
// words: every word the value can be, so a flow offers them in a list. Not needed for two that go together (On and Off,
// Open and Closed…: PAIRS in lib/automations/flow-types.ts), nor for numbers
// progress: how far something under way is (%), beside its words
export interface Reading { key: string; label: string; value: string; progress?: number; group?: "sensor" | "diagnostic"; track?: boolean; quiet?: boolean; words?: string[] }

// A media player (Spotify, a HomePod): what is playing and what it can be told to do. The provider also lists
// mediaControls(media) (src/lib/integrations/media.ts) as the device's controls, so flows, scenes, tiles and wall
// screens reach them like any other. Each control's key is "media:" + a MEDIA_KEYS key, and the provider's action
// function takes it with its value: play, pause, next, previous (none); seek (seconds); volume (0-100); mute and
// shuffle (true/false); repeat ("off" | "all" | "one"); source (the id of one of `sources`)
export const MEDIA_KEYS = ["play", "pause", "next", "previous", "seek", "volume", "shuffle", "repeat", "source"] as const;
export type MediaKey = typeof MEDIA_KEYS[number];
export type MediaCommand = MediaKey | `volume:${string}`;   // the volume of a speaker that plays along (MediaState.also)
export interface MediaState {
  state: "playing" | "paused" | "idle" | "off";
  title?: string;
  artist?: string;
  album?: string;
  artwork?: string;        // image URL (https; a small data URL from a HomePod)
  position?: number;       // seconds, when it was read (at)
  duration?: number;       // seconds
  at?: number;             // epoch ms of the read: the page moves the position on while playing
  volume?: number;         // 0-100
  shuffle?: boolean;
  repeat?: "off" | "all" | "one";
  source?: string;         // the output it plays on (a Spotify Connect device)
  sources?: { value: string; label: string }[];
  also?: { ref: string; name: string; volume: number | null; there: boolean }[];   // other speakers that play the same, each with its own volume (together.ts)
  speakers?: SpeakerSet;   // which of them can play at once
  on?: string;             // where it plays, in words
  supports: MediaKey[];
}

// Speakers that play the same at once: one of the leads (a HomePod; value: its own among `sources`) with any of the others. The value
// for that is in `how` (media.ts makes and reads it)
export interface SpeakerSet { leads: { value: string; label: string; pod: string }[]; others: { ref: string; label: string }[]; how: string }

// What the device said beyond its controls, readings and details, shown on its page only (coverage.ts): more = values
// Tiberius has no name for yet, as they came; missed = what couldn't be read, or isn't used, and why
export interface DeviceReport { more: { label: string; value: string }[]; missed: { what: string; why: string }[] }

// A small device that only talks to another one near it (a gateway, a hub) never answers on the network and is no cloud
// device either. hub: the platform doesn't say by which radio
export const RADIOS = { bluetooth: "Bluetooth", zigbee: "Zigbee", thread: "Thread", infrared: "Infrared", hub: "Hub" } as const;
export type Radio = keyof typeof RADIOS;
export type LinkCount = { local: number; total: number; radios?: Partial<Record<Radio, number>> };

// What a device is, for the Type column and filter
export const DEVICE_KINDS = {
  switch: "Switch", plug: "Plug", light: "Light", cover: "Cover", camera: "Camera", ac: "Air conditioner", remote: "Remote", sensor: "Sensor", vacuum: "Vacuum", media: "Media player", display: "Display", network: "Network", person: "Person", other: "Other",
} as const;
export type DeviceKind = keyof typeof DEVICE_KINDS;

// Hidden characters come along when a key is copied (zero-width spaces): Spotify's player refuses a key with any. What is
// left must be plain letters, digits and signs: the dots shown in place of a hidden key are not
export const cleanKey = (key: string) => key.replace(/[\s\p{C}]/gu, "");
export const SOLOIST_KEY = /^[!-~]{8,4096}$/;

// Something found in Spotify's search. play: what the `spotify:play` command is given
export interface Song { play: string; kind: "song" | "artist" | "album" | "playlist"; title: string; by?: string; album?: string; artwork?: string; duration?: number }

// Spotify: how far a HomePod is as one of its speakers
export interface Speaker { name: string; state: "ready" | "pair" | "wait" | "problem"; text: string }
// While HomePods are connected to Spotify for the first time: waiting for its app to open, a song plays there, or one must be
// started by hand (null: not under way)
export interface ConnectInfo { phase: "open" | "playing" | "press" | null; speakers: Speaker[] }

// Spotify's players that were removed here, by name (Spotify may give one a new id), and the speakers that can play along (ms later than the HomePod)
export interface PlayersInfo { removed: string[]; speakers: { ref: string; name: string; later: number }[] }

// The weather at Home. days: from today; date: YYYY-MM-DD at Home; rain: the chance of it (%)
export interface Weather {
  now: { temperature: number; feels: number; code: number; humidity: number; wind: number; day: boolean };
  hours: { at: string; code: number; temperature: number; rain: number | null; amount: number | null; day: boolean }[];   // from this hour on, a day
  days: { date: string; code: number; max: number; min: number; rain: number | null; amount: number | null; uv: number | null }[];
  sun: { rise: string; set: string } | null;   // today; null: it doesn't rise or set
}

// Firmware being installed (firmware.ts), from the press until a while after its end. which: the reading and version it is of
export interface FirmwareUpdate { state: "installing" | "restarting" | "done" | "failed"; at: string; which: string; version?: string; progress?: number }

export interface Device {
  id: string;
  name: string;
  model?: string;
  kind: DeviceKind;
  online: boolean;
  ip?: string;
  via?: "local" | "cloud";  // how Tiberius reached it on this read: its own local API, or the platform's cloud
  radio?: Radio;            // it isn't on the network itself: what it speaks to the hub or gateway near it
  through?: { id: string; name: string };   // it was added to another device of the integration (a remote on an infrared controller, a lamp on a bridge), which reaches it
  adds?: string;          // devices are added to it elsewhere: how, said on its page while it has none
  power?: number;         // watts, now (devices that meter it)
  energy?: number;        // watt-hours, the device's running total
  controls: DeviceControl[];
  readings: Reading[];
  details: { label: string; value: string }[];   // what the device is: model, id, firmware, address…
  live?: boolean | "mp4"; // camera: the page plays …/live?device={id} (FLV, or fragmented MP4), or shows …/snapshot?device={id} each second
  liveLarge?: boolean;    // camera: …/live?…&large=1 is a sharper video, for the full-window view
  seen?: string;          // network client that isn't connected now: when it last was (ISO instant)
  screen?: boolean;       // wall display (with live): the picture is its screen, touched through …/screen
  learn?: boolean;        // Broadlink remote: can learn IR codes
  media?: MediaState;     // media player: what is playing
  ac?: AcAbout;           // air conditioner by infrared (ac.ts): what each mode can have
  infrared?: AirSetup;    // an infrared remote that is, or may be, an air conditioner's: the protocol it is told in
  speakers?: Speaker[];   // Spotify: the HomePods that aren't connected to it yet
  map?: boolean;          // vacuum: the page shows …/map?device={id} (the floor plan it built)
  weather?: Weather;      // the Weather integration: now and the next days, for the forecast cards
  person?: { state: string; where: "home" | "zone" | "away" | null };   // on dashboards: someone, "Home · 17:10"; null: not known
  updating?: FirmwareUpdate;   // added by the hub
  updateNote?: string;    // new firmware that Tiberius can't install: why, and who can
  report?: DeviceReport;  // only on the device's own page
}

// A device added to another one, in the list on that one's page
export const behindOf = ({ id, name, model, kind, online }: Device) => ({ id, name, model, kind, online });
export type BehindDevice = ReturnType<typeof behindOf>;

// What the pages get for one integration (never the config or its secrets)
export interface IntegrationSummary {
  id: number;
  number: number;             // in its pages' addresses (lib/numbers.ts)
  provider: ProviderKey;
  name: string;
  method: string;
  status: IntegrationStatus;
  statusMessage: string | null;
  checkedAt: string | null;   // ISO instant
  address?: string;           // host: the device (Reolink, Broadlink) or the Shelly server for a cloud key
  account?: string;           // Tuya Access ID, Reolink username
  region?: string;            // Tuya data center
  https?: boolean;            // Reolink
  tls?: boolean;              // MQTT
  prefix?: string;            // MQTT: where devices announce themselves
  site?: string;              // UniFi
  sender?: string;            // SMS.to: who it says it is from
  header?: string;            // REST: the name of its sign-in header
  hosts?: string[];           // Broadlink: every device's address; HomePod: the speakers' typed addresses
  discover?: boolean;         // HomePod: speakers are also found on the network
  clientId?: string;          // Spotify: the app's Client ID (public in OAuth, not a secret); SMS.to: the one it signs in with
  soloist?: boolean;          // Spotify: a Soloist key is saved (Spotify on HomePods)
  signedIn?: boolean;         // Anthropic, OpenAI: the account is signed in. DeepSeek: it has a key
  backup?: { ends: string; used: boolean };   // Anthropic: a backup token is kept, until when, and if it is in use
  model?: string;             // An AI: the model in use
  effort?: string;            // An AI: how much it thinks; left out: as its maker sets it
  voice?: string;             // ElevenLabs, OpenAI Voice; "": answers on the screen only (ElevenLabs)
  language?: string;          // the same: one of SPOKEN, or ""
  patience?: number;          // the same: seconds a conversation listens while nobody speaks, one of PATIENCES
  answers?: string;           // the same: who thinks, one of Speech.ais; "": the first account
  token?: boolean;            // Bitfocus Companion: it has an access token
  signInEnds?: string;        // Spotify, Anthropic: when the sign-in ends (ISO), and the email before that
  reminderEmail?: string;
  reminderDays?: number;
  onlyDevice?: string;        // Integrations list: the id of its device, when it has just one (the card opens it)
  link?: LinkCount;       // how its devices were reached on the last read
}

export interface IntegrationDevices {
  integration: IntegrationSummary;
  devices: Device[];
  error?: string;
  models?: AiModel[];         // An AI: what the account can use
  usage?: AiUsage;            // and what of its plan is used
  talks?: { on: boolean; patience: number | null };   // ChatGPT: whether conversations use its voice; patience: null: chosen in the voice integration
  twin?: string;              // the name of another integration signed in with the same account
  speech?: Speech;            // ElevenLabs, OpenAI Voice
  searching?: boolean;        // a search of the local network for its devices is running (Tuya)
  waiting?: string[];         // as last known: the devices that have to be asked again (the others tell their changes themselves)
  unread?: boolean;           // never read yet: which devices it has isn't known
}

// What a page of devices is sent while they are read (device-stream.ts): all as last known; one that answered (device: when
// it differs); an integration read to its end (its devices that differ, and which it has now)
export type DeviceLine = { groups: IntegrationDevices[] } | { id: number; answered: string; device?: Device } | { group: IntegrationDevices; ids: string[] };

// Spotify's Redirect URI for this Tiberius, and why Spotify would refuse it: it takes https://… or a loopback IP, never
// "localhost" or http with a name
export function spotifyRedirect(origin: string): { uri: string; problem?: string } {
  const uri = `${origin}/api/management/spotify/callback`;
  const url = new URL(origin);
  if (url.protocol === "https:" || url.hostname === "127.0.0.1" || url.hostname === "[::1]") return { uri };
  return {
    uri,
    problem: url.hostname === "localhost"
      ? `Spotify doesn't accept "localhost". Open Tiberius at http://127.0.0.1${url.port ? `:${url.port}` : ""} to add it, or use its HTTPS address.`
      : "Spotify only accepts an HTTPS address (or http://127.0.0.1 on this computer). Open Tiberius through its HTTPS address to add it.",
  };
}
