import { mysqlTable, char, varchar, text, mediumtext, timestamp, int, double, boolean, primaryKey, index, uniqueIndex, customType, type AnyMySqlColumn } from "drizzle-orm/mysql-core";
import type { LocationProblem } from "@/lib/location/people-types";

const mediumblob = customType<{ data: Buffer }>({ dataType: () => "mediumblob" });

export const settings = mysqlTable("webapp_settings", {
  key: varchar("key", { length: 255 }).primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow(),
});

export const permission_groups = mysqlTable("webapp_permission_groups", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  description: varchar("description", { length: 500 }),
  permissions: text("permissions").notNull().default("[]"),
  createdAt: timestamp("created_at").defaultNow(),
});

// The permission groups that are Entra ID groups (their members come from there)
export const entra_groups = mysqlTable("webapp_entra_groups", {
  groupId: int("group_id").primaryKey().references(() => permission_groups.id, { onDelete: "cascade" }),
  oid: varchar("oid", { length: 64 }).notNull().unique(),
});

export const users = mysqlTable("webapp_users", {
  id: int("id").autoincrement().primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  username: varchar("username", { length: 255 }).unique(),
  displayName: varchar("display_name", { length: 255 }),
  source: varchar("source", { length: 50 }).notNull().default("local"),
  azureOid: varchar("azure_oid", { length: 255 }),
  passwordHash: varchar("password_hash", { length: 255 }),
  disabled: boolean("disabled").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const user_groups = mysqlTable("webapp_user_groups", {
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  groupId: int("group_id").notNull().references(() => permission_groups.id, { onDelete: "cascade" }),
}, t => [primaryKey({ columns: [t.userId, t.groupId] })]);

// What each user may do by themselves (permissions.ts), as a JSON list; their groups come on top. No row: nothing
export const user_access = mysqlTable("webapp_user_access", {
  userId: int("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  permissions: text("permissions").notNull(),
});

// The theme each user chose (user-theme.ts): the same on every browser they sign in on. NULL: never chosen
export const user_themes = mysqlTable("webapp_user_themes", {
  userId: int("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  theme: varchar("theme", { length: 10 }),
  design: varchar("design", { length: 20 }),
  glass: text("glass"),
});

// What each user is notified about (notifications/kinds.ts), as JSON. No row: the defaults
export const notification_prefs = mysqlTable("webapp_notification_prefs", {
  userId: int("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  prefs: text("prefs").notNull(),
});

// What each user's Home shows (dashboards/home.ts). No row: the page made from the areas
export const user_homes = mysqlTable("webapp_user_homes", {
  userId: int("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  dashboardId: int("dashboard_id").notNull().references((): AnyMySqlColumn => dashboards.id, { onDelete: "cascade" }),
});

export const sessions = mysqlTable("webapp_sessions", {
  id: varchar("id", { length: 255 }).primaryKey(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const audit_logs = mysqlTable("webapp_audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  userEmail: varchar("user_email", { length: 255 }),
  action: varchar("action", { length: 100 }).notNull(),
  resource: varchar("resource", { length: 255 }).notNull(),
  detail: text("detail"),
  ip: varchar("ip", { length: 45 }),
  createdAt: timestamp("created_at").defaultNow(),
}, t => [index("webapp_audit_logs_created").on(t.createdAt), index("webapp_audit_logs_user").on(t.userEmail)]);

// The iPhones that get notifications: token is where Apple delivers them, publicKey what messages to it are sealed with
export const iphones = mysqlTable("webapp_iphones", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 200 }).notNull().unique("webapp_iphones_token"),
  sandbox: boolean("sandbox").notNull().default(false),
  publicKey: varchar("public_key", { length: 100 }).notNull(),
  label: varchar("label", { length: 100 }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

// Those their person removed in Settings: opening the app there doesn't add them again. hash is of the token
export const iphones_removed = mysqlTable("webapp_iphones_removed", {
  hash: char("hash", { length: 64 }).primaryKey(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
});

// Connected platforms (Management → Integrations). `config` is the provider's settings and secrets as AES-256-GCM
// encrypted JSON (see src/lib/integrations/store.ts); status is the result of the last connection check.
export const integrations = mysqlTable("webapp_integrations", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  config: text("config").notNull(),
  status: varchar("status", { length: 32 }).notNull().default("pending"),
  statusMessage: varchar("status_message", { length: 500 }),
  checkedAt: timestamp("checked_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// The name each device, scene, flow and area has in Bitfocus Companion (light.kitchen), and what it stands for. It stays when the
// device is renamed: buttons are made with it (lib/companion/ids.ts)
export const companion_entities = mysqlTable("webapp_companion_entities", {
  entityId: varchar("entity_id", { length: 100 }).primaryKey(),
  ref: varchar("ref", { length: 255 }).notNull().unique(),
});

// What Tiberius learned about an integration's devices to reach them on the local network (cloud inventory, addresses,
// Tuya local keys and datapoint numbers) as encrypted JSON, and how many devices answered locally on the last read
export const integration_links = mysqlTable("webapp_integration_links", {
  integrationId: int("integration_id").primaryKey(),
  data: mediumtext("data").notNull(),
  local: int("local").notNull().default(0),
  total: int("total").notNull().default(0),
  updatedAt: timestamp("updated_at"),
});

// Each integration's devices as they last were (encrypted JSON), for the pages after a restart (last-states.ts)
export const device_last = mysqlTable("webapp_device_last", {
  integrationId: int("integration_id").primaryKey(),
  devices: mediumtext("devices").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

// Spotify on a HomePod: the sign-in of its Spotify player (Soloist's own files), compressed and encrypted, as bytes.
export const homepod_spotify = mysqlTable("webapp_homepod_spotify", {
  integrationId: int("integration_id").notNull(),
  deviceId: varchar("device_id", { length: 100 }).notNull(),
  data: mediumblob("data").notNull(),
}, t => [primaryKey({ columns: [t.integrationId, t.deviceId] })]);

// The volume each HomePod is held at: only the slider and automations raise it, never the speaker itself.
export const homepod_volumes = mysqlTable("webapp_homepod_volumes", {
  integrationId: int("integration_id").notNull(),
  deviceId: varchar("device_id", { length: 100 }).notNull(),
  volume: int("volume").notNull(),
}, t => [primaryKey({ columns: [t.integrationId, t.deviceId] })]);

// What Spotify was playing on each HomePod (JSON), so it goes on after a restart; no row: nothing
export const homepod_playing = mysqlTable("webapp_homepod_playing", {
  integrationId: int("integration_id").notNull(),
  deviceId: varchar("device_id", { length: 100 }).notNull(),
  playing: text("playing").notNull(),
}, t => [primaryKey({ columns: [t.integrationId, t.deviceId] })]);

// Last state Tiberius saw for each device (on/off of every switch, online): each change the device hub hands over is
// compared with it and recorded in webapp_device_events.
export const device_states = mysqlTable("webapp_device_states", {
  integrationId: int("integration_id").notNull(),
  deviceId: varchar("device_id", { length: 100 }).notNull(),
  state: text("state").notNull(),
  changedAt: timestamp("changed_at"),
}, t => [primaryKey({ columns: [t.integrationId, t.deviceId] })]);

// A device's history: changes made through Tiberius (user_email set) and changes seen on a later read
export const device_events = mysqlTable("webapp_device_events", {
  id: int("id").autoincrement().primaryKey(),
  integrationId: int("integration_id").notNull(),
  deviceId: varchar("device_id", { length: 100 }).notNull(),
  text: varchar("text", { length: 255 }).notNull(),
  userEmail: varchar("user_email", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow(),
}, t => [index("webapp_device_events_device").on(t.integrationId, t.deviceId, t.createdAt)]);

// Wall-screen dashboards: pages of tiles (layout JSON); opened without signing in through their secret token
export const dashboards = mysqlTable("webapp_dashboards", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  token: varchar("token", { length: 64 }).notNull(),
  layout: mediumtext("layout").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at"),
}, t => [uniqueIndex("webapp_dashboards_token").on(t.token)]);

// What was said to the AI about a flow, a scene or a dashboard (messages JSON), to go on from there; removed with it
export const ai_talks = mysqlTable("webapp_ai_talks", {
  kind: varchar("kind", { length: 20 }).notNull(),   // flow, scene, dashboard, floorplan, chat (one of webapp_chats)
  targetId: int("target_id").notNull(),
  messages: mediumtext("messages").notNull(),
}, t => [primaryKey({ columns: [t.kind, t.targetId] })]);

// The chats of each person (lib/chat/chats.ts); what was said in them is in webapp_ai_talks
export const chats = mysqlTable("webapp_chats", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 8 }).notNull(),   // in the address of its page
  userId: int("user_id").notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  named: boolean("named").notNull(),   // by the AI or the person; until then it is what was asked first
  usedAt: timestamp("used_at").notNull(),
}, t => [uniqueIndex("webapp_chats_code").on(t.code), index("webapp_chats_user").on(t.userId)]);

// What the AI remembers for every flow, scene or dashboard (place: one of them, or all): see ai-chat/memory.ts
export const ai_memory = mysqlTable("webapp_ai_memory", {
  id: int("id").autoincrement().primaryKey(),
  place: varchar("place", { length: 20 }).notNull(),
  text: varchar("text", { length: 500 }).notNull(),
  fromKind: varchar("from_kind", { length: 20 }),   // the chat it was said in; null: added by hand
  fromId: int("from_id"),
});

// What the values of devices mean, by kind and name ("text:Occupancy"): those with the same `same` mean the same (automations/meanings.ts)
export const value_meanings = mysqlTable("webapp_value_meanings", {
  name: varchar("name", { length: 255 }).primaryKey(),
  same: varchar("same", { length: 255 }).notNull(),
  label: varchar("label", { length: 100 }).notNull(),
  says: varchar("says", { length: 255 }).notNull(),   // its unit, or the words it can say
});

// The Notifications page: what is or was wrong, new or in need of a look (lib/notifications/notices.ts)
export const notices = mysqlTable("webapp_notices", {
  id: int("id").autoincrement().primaryKey(),
  fact: varchar("fact", { length: 255 }).notNull(),   // what it is: the same one while it lasts
  area: varchar("area", { length: 10 }).notNull(),    // alert, problem or update
  need: varchar("need", { length: 20 }).notNull(),    // the section whoever sees it has
  title: varchar("title", { length: 255 }).notNull(),
  body: varchar("body", { length: 500 }).notNull(),
  href: varchar("href", { length: 255 }).notNull(),
  since: timestamp("since").notNull(),
  ended: timestamp("ended"),                          // null: it still is so
  dismissed: boolean("dismissed").notNull().default(false),
}, t => [index("webapp_notices_ended").on(t.ended)]);

// Put off until then ("Later"); no row: it isn't
export const notices_later = mysqlTable("webapp_notices_later", {
  noticeId: int("notice_id").primaryKey().references(() => notices.id, { onDelete: "cascade" }),
  until: timestamp("until").notNull(),
});

// What was said to a speaker ("integration:device") or by a user to the microphone button ("user:1"): see voice/memory.ts
export const voice_memory = mysqlTable("webapp_voice_memory", {
  id: varchar("id", { length: 100 }).primaryKey(),
  userId: int("user_id").references(() => users.id, { onDelete: "cascade" }),
  memory: mediumtext("memory").notNull(),
});

// All that was ever said to a speaker and answered, for the chat on its page, until somebody forgets it (voice/memory.ts)
export const voice_talks = mysqlTable("webapp_voice_talks", {
  id: int("id").autoincrement().primaryKey(),
  speaker: varchar("speaker", { length: 100 }).notNull(),    // "integration:device"
  role: varchar("role", { length: 10 }).notNull(),           // user, assistant
  text: text("text").notNull(),
  who: varchar("who", { length: 255 }),                      // the AI that answered, or who typed it; null: said aloud
  at: timestamp("at").notNull(),
}, t => [index("webapp_voice_talks_speaker").on(t.speaker, t.id)]);

// The text messages Tiberius sent through SMS.to, one row for each number: its page shows these, never the account's others
export const sms_sent = mysqlTable("webapp_sms_sent", {
  id: int("id").autoincrement().primaryKey(),
  integrationId: int("integration_id").notNull(),
  ref: varchar("ref", { length: 100 }).notNull(),            // SMS.to's id of the message, or of the campaign it makes for several numbers
  number: varchar("number", { length: 20 }).notNull(),
  message: text("message").notNull(),
  status: varchar("status", { length: 30 }).notNull(),       // SMS.to's word, as it was asked last ("": not yet)
  sentAt: timestamp("sent_at").notNull(),
}, t => [index("webapp_sms_sent_integration").on(t.integrationId, t.id)]);

// A dashboard's number, for its address (/kiosk/1)
export const dashboard_numbers = mysqlTable("webapp_dashboard_numbers", {
  dashboardId: int("dashboard_id").primaryKey(),
  number: int("number").notNull(),
}, t => [uniqueIndex("webapp_dashboard_numbers_number").on(t.number)]);

// The number a dashboard had before another's deletion moved it: wall screens set to it still open it
export const dashboard_old_numbers = mysqlTable("webapp_dashboard_old_numbers", {
  number: int("number").primaryKey(),
  dashboardId: int("dashboard_id").notNull(),
});

// Rooms (Location → Areas) and the devices in each (a device is in one area at most)
// Groups of devices for flows: a name and any devices (automations/device-groups.ts). members: JSON
export const device_groups = mysqlTable("webapp_device_groups", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  members: mediumtext("members").notNull(),
});

export const areas = mysqlTable("webapp_areas", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  icon: varchar("icon", { length: 40 }).notNull(),
  sort: int("sort").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
});
export const device_areas = mysqlTable("webapp_device_areas", {
  integrationId: int("integration_id").notNull(),
  deviceId: varchar("device_id", { length: 100 }).notNull(),
  areaId: int("area_id").notNull(),
}, t => [primaryKey({ columns: [t.integrationId, t.deviceId] }), index("webapp_device_areas_area").on(t.areaId)]);

// Places on the map (Location → Zones): Home is where Tiberius is; the phone app tells who is in which zone
export const zones = mysqlTable("webapp_zones", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  latitude: double("latitude").notNull(),
  longitude: double("longitude").notNull(),
  radius: int("radius").notNull(),
  home: boolean("home").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

// Who uses Tiberius from a phone: what the phone last told about itself (JSON) and where it last was, nothing older
export const people = mysqlTable("webapp_people", {
  userId: int("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  phone: text("phone"),
  latitude: double("latitude"),
  longitude: double("longitude"),
  accuracy: double("accuracy"),
  altitude: double("altitude"),
  speed: double("speed"),
  locatedAt: timestamp("located_at"),
  problem: varchar("problem", { length: 20 }).$type<LocationProblem>(),
  seenAt: timestamp("seen_at").notNull(),
});

// Whether each person's phone is in a zone
export const people_zones = mysqlTable("webapp_people_zones", {
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  zoneId: int("zone_id").notNull().references(() => zones.id, { onDelete: "cascade" }),
  inside: boolean("inside").notNull(),
  since: timestamp("since").notNull(),
}, t => [primaryKey({ columns: [t.userId, t.zoneId] })]);

// The key in the links a person's phone opens on arriving and leaving: its hash to find it, encrypted to show it
export const phone_links = mysqlTable("webapp_phone_links", {
  userId: int("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  hash: varchar("hash", { length: 64 }).notNull().unique(),
  secret: varchar("secret", { length: 255 }).notNull(),
});

// Scenes: device states set together (actions JSON)
export const scenes = mysqlTable("webapp_scenes", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  icon: varchar("icon", { length: 40 }).notNull(),
  actions: mediumtext("actions").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at"),
});

// Flows: automations drawn as cards (graph JSON: When, And, Then cards and the wires between them)
export const flows = mysqlTable("webapp_flows", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  graph: mediumtext("graph").notNull(),
  lastRunAt: timestamp("last_run_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at"),
});
// What each flow did, newest first (kept short: the last 50 per flow)
export const flow_runs = mysqlTable("webapp_flow_runs", {
  id: int("id").autoincrement().primaryKey(),
  flowId: int("flow_id").notNull(),
  trigger: varchar("trigger", { length: 255 }).notNull(),
  result: varchar("result", { length: 20 }).notNull(),
  detail: text("detail").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, t => [index("webapp_flow_runs_flow").on(t.flowId, t.createdAt)]);
// What flows keep between runs (memory.ts): variables (flow 0), and when a "Not too often" card last said Yes
export const flow_values = mysqlTable("webapp_flow_values", {
  flowId: int("flow_id").notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  value: text("value").notNull(),
}, t => [primaryKey({ columns: [t.flowId, t.name] })]);

// Dashboards' graphs: numeric values (power, number controls, readings) from the device hub, saved on the minute when
// changed and every 15 min when steady, kept 7 days. Each value's device and name are written once, in sample_series; the
// values only have its number, which makes them less than half the size. entity: "power", "c:<control key>" or "r:<reading key>".
export const sample_series = mysqlTable("webapp_sample_series", {
  id: int("id").autoincrement().primaryKey(),
  integrationId: int("integration_id").notNull(),
  deviceId: varchar("device_id", { length: 100 }).notNull(),
  entity: varchar("entity", { length: 70 }).notNull(),
}, t => [uniqueIndex("webapp_sample_series_entity").on(t.integrationId, t.deviceId, t.entity)]);
export const samples = mysqlTable("webapp_samples", {
  seriesId: int("series_id").notNull().references(() => sample_series.id, { onDelete: "cascade" }),
  at: timestamp("at").notNull(),
  value: double("value").notNull(),
}, t => [primaryKey({ columns: [t.seriesId, t.at] })]);

// Floorplans: a picture with the devices placed on it (plan JSON)
export const floorplans = mysqlTable("webapp_floorplans", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  plan: mediumtext("plan").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at"),
});

// Pictures uploaded for dashboards' Picture cards, base64, and for floorplans (dashboard_id: the floorplan's id below
// zero); removed with their dashboard, card or floorplan
export const dashboard_images = mysqlTable("webapp_dashboard_images", {
  id: int("id").autoincrement().primaryKey(),
  dashboardId: int("dashboard_id").notNull(),
  type: varchar("type", { length: 20 }).notNull(),
  data: mediumtext("data").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, t => [index("webapp_dashboard_images_dashboard").on(t.dashboardId)]);
