import { cookies, headers } from "next/headers";
import { listMemory, memoryCount } from "./ai-chat/memory";
import { requireAccess, requireUser, type User } from "./auth";
import { flowCounts, groupsShown, variablesShown } from "@/lib/automations/flow-parts";
import { flowsSaid } from "@/lib/automations/flows-said";
import { listScenes } from "./automations/scenes";
import { getAddresses } from "./dashboards/access";
import { listChats } from "./chat/chats";
import { homeChoices, homeOf } from "./dashboards/home";
import { kioskState } from "./dashboards/kiosk";
import { getDashboard, linkNumbers, listDashboards } from "./dashboards/store";
import { listFloorplans } from "./floorplan/store";
import { devicesAsKnown } from "./integrations";
import { connectedAis } from "./integrations/ai";
import { listed } from "./integrations/listed";
import { listAreas } from "./location/areas";
import { listPeople } from "./location/people";
import { listZones } from "./location/zones";
import { NOTICES_NEED, listNotices } from "./notifications/notices";
import { may, type Need } from "./permissions";
import { listGroups, listUsers } from "./user-groups";
import { shownTheme } from "./user-theme";
import { getWebappInfo } from "./webapp";

// What each page of the menu shows. A press on the menu never waits for it: the browser holds the pages themselves (they
// have nothing of the database in them) and what they showed last, and reads this behind them (components/paged.tsx)

async function home(user: User) {
  // The page made from the areas is for who may see devices; anyone else has a dashboard: the one they chose, or the first
  const automatic = may(user.access, "devices", "areas"), shown = may(user.access, "dashboards");
  const [own, dashboards, areas] = await Promise.all([shown ? homeOf(user.id) : null, shown ? homeChoices() : [], automatic ? listAreas() : []]);
  const open = own ?? (!automatic && dashboards.length ? await getDashboard(dashboards[0].id) : null);
  const choice = { current: open && { id: open.id, number: (await linkNumbers())[open.id], name: open.name }, dashboards, automatic, rooms: areas.some(a => a.devices.length) };
  if (open) return { shows: "dashboard" as const, choice, token: open.token, initial: await kioskState(open) };
  if (!automatic) return { shows: "nothing" as const, name: user.displayName || user.email, dashboards: shown };
  const [scenes, devices] = await Promise.all([may(user.access, "scenes") ? listScenes() : [], devicesAsKnown()]);
  return { shows: "areas" as const, devices, areas, scenes, choice };
}

async function dashboards() {
  const [all, addresses, numbers, memory] = await Promise.all([listDashboards(), headers().then(getAddresses), linkNumbers(), memoryCount("dashboard")]);
  return {
    memory,
    addresses,
    dashboards: all.map(d => ({ id: d.id, name: d.name, number: numbers[d.id], pages: d.layout.pages.length, cards: d.layout.pages.reduce((n, p) => n + p.cards.length, 0) })),
  };
}

async function visual(user: User) {
  const [webapp, { theme, design, glass }] = await Promise.all([getWebappInfo(), cookies().then(shownTheme)]);
  return { admin: user.isAdmin, initial: { mode: glass[design].dark ? "dark" as const : theme, design, glass, colours: webapp.colours, ownColours: webapp.ownColours } };
}

async function together<T extends Record<string, unknown>>(parts: { [K in keyof T]: Promise<T[K]> }): Promise<T> {
  const keys = Object.keys(parts), values = await Promise.all(Object.values(parts));
  return Object.fromEntries(keys.map((k, i) => [k, values[i]])) as T;
}

const countOf = async (all: Promise<unknown[]>) => ({ list: (await all).length });

const PAGES = {
  home: { needs: [], load: home },
  notifications: { needs: [...NOTICES_NEED], load: async user => ({ ...await listNotices(user.access), asks: may(user.access, "chat") && (await connectedAis("chat")).length > 0 }) },
  devices: { needs: ["devices"], load: () => together({ devices: devicesAsKnown(), areas: listAreas() }) },
  integrations: { needs: ["integrations"], load: () => together({ integrations: listed() }) },
  dashboards: { needs: ["dashboards"], load: dashboards },
  floorplans: { needs: ["floorplans"], load: async () => ({ plans: (await listFloorplans()).map(({ id, number, name, imageId, items }) => ({ id, number, name, imageId, placed: items.length })) }) },
  chat: { needs: ["chat"], load: (user: User) => together({ chats: listChats(user.id), ais: connectedAis("chat") }) },
  flows: { needs: ["flows"], load: () => together({ flows: flowsSaid(), counts: flowCounts() }) },
  groups: { needs: ["flows:edit"], load: () => together({ groups: groupsShown(), counts: flowCounts() }) },
  variables: { needs: ["flows:edit"], load: () => together({ variables: variablesShown(), counts: flowCounts() }) },
  flowMemory: { needs: ["flows:edit"], load: () => together({ entries: listMemory("flow"), counts: flowCounts() }) },
  sceneMemory: { needs: ["scenes:edit"], load: () => together({ entries: listMemory("scene"), counts: countOf(listScenes()) }) },
  dashboardMemory: { needs: ["dashboards:edit"], load: () => together({ entries: listMemory("dashboard"), counts: countOf(listDashboards()) }) },
  scenes: { needs: ["scenes"], load: () => together({ scenes: listScenes(), memory: memoryCount("scene") }) },
  areas: { needs: ["areas"], load: () => together({ areas: listAreas(), devices: devicesAsKnown() }) },
  zones: { needs: ["zones"], load: () => together({ zones: listZones() }) },
  people: { needs: ["people"], load: () => together({ zones: listZones(), people: listPeople() }) },
  security: { needs: ["security"], load: async (user: User) => ({ ...await together({ users: listUsers(), groups: listGroups() }), selfId: user.id }) },
  visual: { needs: [], load: visual },
} satisfies Record<string, { needs: Need[]; load: (user: User) => Promise<object> }>;

export type PageName = keyof typeof PAGES;
export type PageData<N extends PageName> = Awaited<ReturnType<(typeof PAGES)[N]["load"]>>;
export const isPageName = (name: string): name is PageName => Object.hasOwn(PAGES, name);
export const needsOf = (name: PageName): Need[] => PAGES[name].needs;
export const loadPage = <N extends PageName>(name: N, user: User) => PAGES[name].load(user) as Promise<PageData<N>>;

// What a page of the menu is given. Opened by its address it comes whole. Opened from another page, or fetched by a link
// that shows the menu, it is only the page, without a question to the database: the browser reads the rest itself.
// read: the browser reads again when this changes (router.refresh)
export async function opened<N extends PageName>(name: N): Promise<{ first: PageData<N> | null; read: number }> {
  const read = Date.now(), whole = (await headers()).get("accept")?.includes("text/html"), needs = needsOf(name);
  if (!whole) return { first: null, read };
  const user = await (needs.length ? requireAccess(...needs) : requireUser());
  // As JSON, as the browser reads it later
  return { first: JSON.parse(JSON.stringify(await loadPage(name, user))) as PageData<N>, read };
}
