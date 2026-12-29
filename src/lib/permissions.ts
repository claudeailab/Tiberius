// What someone may do: for each section of the menu nothing, use it, or also change it. A person has their own, and on top
// what their groups give. An administrator has everything, also what is added later. Used by the server and the pages

export type Level = "use" | "edit";
type Entry = { key: string; label: string; whole?: boolean };   // whole: there is only having it or not

// In the order of the menu (nav.ts). What everyone has isn't here: Home, their account, Visual, their own notifications
const LIST = [
  { title: "Management", items: [{ key: "devices", label: "Devices" }, { key: "integrations", label: "Integrations" }, { key: "dashboards", label: "Dashboards" }, { key: "floorplans", label: "Floorplans" }] },
  { title: "Automations", items: [{ key: "chat", label: "Chat", whole: true }, { key: "flows", label: "Flows" }, { key: "scenes", label: "Scenes" }] },
  { title: "Location", items: [{ key: "areas", label: "Areas" }, { key: "zones", label: "Zones" }, { key: "people", label: "People" }] },
  { title: "Configuration", items: [{ key: "audit", label: "Audit", whole: true }, { key: "connect", label: "Connect", whole: true }, { key: "security", label: "Security", whole: true }, { key: "backup", label: "Backup", whole: true }, { key: "timezone", label: "Timezone", whole: true }] },
] as const;
export type Section = typeof LIST[number]["items"][number]["key"];
export const ACCESS_SECTIONS: readonly { title: string; items: readonly (Entry & { key: Section })[] }[] = LIST;
const ITEMS = ACCESS_SECTIONS.flatMap(s => s.items);

export type Access = Partial<Record<Section, Level>>;
// "flows": may use them. "flows:edit": may also change them
export type Need = Section | `${Section}:edit`;

export const EVERYTHING: Access = Object.fromEntries(ITEMS.map(i => [i.key, "edit"]));

export function may(access: Access, ...any: Need[]): boolean {
  return any.some(n => { const [section, edit] = n.split(":") as [Section, string?]; return edit ? access[section] === "edit" : !!access[section]; });
}

// Whoever has one of these works with the devices themselves: their page, an area, a floorplan, or an editor that lists them
export const DEVICES_SHOWN: Need[] = ["devices", "integrations", "areas", "floorplans", "dashboards:edit", "scenes:edit", "flows:edit"];

// And who sees what the devices do as it happens
export const HOME_SHOWN: Need[] = [...DEVICES_SHOWN, "dashboards", "scenes", "flows"];

// ---- As it is kept: "administrator", or "devices:use", "scenes:edit", … ----

export const ADMINISTRATOR = "administrator";
export const ACCESS_KEYS = [ADMINISTRATOR, ...ITEMS.flatMap(i => i.whole ? [`${i.key}:edit`] : [`${i.key}:use`, `${i.key}:edit`])] as [string, ...string[]];

export function accessOf(keys: string[]): Access {
  if (keys.includes(ADMINISTRATOR)) return EVERYTHING;
  const access: Access = {};
  for (const k of keys) {
    const [section, level] = k.split(":") as [Section, Level];
    if (ACCESS_KEYS.includes(k) && access[section] !== "edit") access[section] = level;
  }
  return access;
}
// Everything there is makes an administrator
export const keysOf = (access: Access): string[] => covers(access, EVERYTHING) ? [ADMINISTRATOR] : ITEMS.flatMap(i => access[i.key] ? [`${i.key}:${access[i.key]}`] : []);

// Whether `mine` holds everything of `theirs`: nobody gives more than they have, or changes someone who has more
export const covers = (mine: Access, theirs: Access) => ITEMS.every(i => !theirs[i.key] || mine[i.key] === "edit" || mine[i.key] === theirs[i.key]);

// ---- Ready-made kinds of users: a start, every section can still be changed ----

export const USER_TYPES: { key: string; label: string; about: string; access: Access }[] = [
  { key: "administrator", label: "Administrator", about: "Everything", access: EVERYTHING },
  { key: "family", label: "Family", about: "Uses it all, edits scenes", access: { devices: "use", dashboards: "use", floorplans: "use", flows: "use", scenes: "edit", areas: "use", zones: "use", people: "use" } },
  { key: "guest", label: "Guest", about: "Home and dashboards only", access: { dashboards: "use" } },
  { key: "installer", label: "Installer", about: "Devices, integrations, areas", access: { devices: "edit", integrations: "edit", areas: "edit" } },
];
export const typeOf = (access: Access) => USER_TYPES.find(t => covers(t.access, access) && covers(access, t.access));

// "Family", "Dashboards, Scenes (edit)", "Nothing"
export function accessText(access: Access): string {
  const type = typeOf(access);
  return type?.label ?? (ITEMS.filter(i => access[i.key]).map(i => `${i.label}${!i.whole && access[i.key] === "edit" ? " (edit)" : ""}`).join(", ") || "Nothing");
}

// What "user" meant until v0.1.284: everything but the administrators' pages
export const FORMER_USER = keysOf({ ...EVERYTHING, audit: undefined, connect: undefined, security: undefined, timezone: undefined });
