import { Bell, Boxes, Brain, Cable, ClipboardList, Clock, DatabaseBackup, ScrollText, Cpu, House, LayoutDashboard, Map, MonitorSmartphone, MapPin, MessagesSquare, Palette, PlugZap, Settings, ShieldCheck, SlidersHorizontal, Sparkles, SunMoon, UsersRound, Variable, Workflow } from "lucide-react";

import type { PageName } from "@/lib/pages";
import { may, type Access, type Need, type Section } from "@/lib/permissions";

export interface NavItem { href: string; label: string; icon: React.ElementType; exact?: boolean; section?: Section; needs?: Need[]; app?: boolean; page?: PageName }   // section: only who has it sees it, and its page lets in nobody else. needs: the same with any of these. app: only in the iPhone app. page: what it shows (pages.ts), kept by the browser so that it opens at once

// The first page: the house as it is now
export const HOME: NavItem = { href: "/", label: "Home", icon: LayoutDashboard, exact: true, page: "home" };

// What is wrong, new or in need of a look: below Home in the sidebar, the bell in a phone's title bar
export const NOTICES: NavItem = { href: "/notifications", label: "Notifications", icon: Bell, page: "notifications" };
export const seesNotices = (access: Access) => may(access, "devices", "integrations", "flows");

const shownTo = (access: Access) => (item: NavItem) => (!item.section || may(access, item.section)) && (!item.needs || may(access, ...item.needs));

// The sections of the desktop sidebar, and of the Management tab's grouped list on a phone
export const sectionsFor = (access: Access) => SECTIONS.map(s => ({ ...s, items: s.items.filter(shownTo(access)) })).filter(s => s.items.length);

// Automations → Configuration: a tab each, a page each on a phone. What flows, scenes and dashboards share, and what the AI goes by
export const INSTRUCTIONS_NEED: Need[] = ["chat", "flows", "scenes"];
const AUTOMATION: (NavItem & { needs: Need[] })[] = [
  { href: "/configuration/groups", label: "Groups", icon: Boxes, needs: ["flows:edit"], page: "groups" },
  { href: "/configuration/variables", label: "Variables", icon: Variable, needs: ["flows:edit"], page: "variables" },
  { href: "/configuration/memory", label: "Memory", icon: Brain, needs: ["flows:edit", "scenes:edit", "dashboards:edit"], page: "memory" },
  { href: "/configuration/ai", label: "AI", icon: Sparkles, needs: ["integrations:edit"], page: "aiUses" },
  { href: "/configuration/instructions", label: "AI Instructions", icon: ScrollText, needs: INSTRUCTIONS_NEED },
];
export const NEEDS_CONFIGURATION: Need[] = [...new Set(AUTOMATION.flatMap(t => t.needs))];
export const automationTabs = (access: Access) => AUTOMATION.filter(shownTo(access));

const SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: "Management", items: [
      { href: "/devices", label: "Devices", icon: Cpu, section: "devices", page: "devices" },
      { href: "/integrations", label: "Integrations", icon: PlugZap, section: "integrations", page: "integrations" },
      { href: "/dashboards", label: "Dashboards", icon: MonitorSmartphone, section: "dashboards", page: "dashboards" },
      { href: "/floorplans", label: "Floorplans", icon: Map, section: "floorplans", page: "floorplans" },
    ],
  },
  {
    title: "Automations", items: [
      { href: "/chat", label: "Chat", icon: MessagesSquare, section: "chat", page: "chat" },
      { href: "/flows", label: "Flows", icon: Workflow, section: "flows", page: "flows" },
      { href: "/scenes", label: "Scenes", icon: Palette, section: "scenes", page: "scenes" },
      { href: "/configuration", label: "Configuration", icon: SlidersHorizontal, needs: NEEDS_CONFIGURATION },
    ],
  },
  {
    title: "Location", items: [
      { href: "/areas", label: "Areas", icon: House, section: "areas", page: "areas" },
      { href: "/zones", label: "Zones", icon: MapPin, section: "zones", page: "zones" },
      { href: "/people", label: "People", icon: UsersRound, section: "people", page: "people" },
    ],
  },
  {
    title: "Configuration", items: [
      { href: "/audit", label: "Audit", icon: ClipboardList, section: "audit" },
      { href: "/connect", label: "Connect", icon: Cable, section: "connect" },
      { href: "/security", label: "Security", icon: ShieldCheck, section: "security", page: "security" },
      { href: "/settings", label: "Settings", icon: Settings, page: "visual" },
    ],
  },
];

// What is read once Tiberius is open, so that a press on any of them shows it at once
export const readFor = (access: Access) => [...MENU_PAGES, ...AUTOMATION].filter(shownTo(access));
export const MENU_PAGES: NavItem[] = [HOME, NOTICES, ...SECTIONS.flatMap(s => s.items)];
// The pages that have nothing in them that changes: a link to one fetches it whole while the link is on screen, so that a
// press opens it without the server
const WHOLE = new Set([...MENU_PAGES.map(i => i.href), "/management", "/account", "/whats-new", ...AUTOMATION.map(i => i.href)]);
export const fetchWhole = (href: string) => WHOLE.has(href) || undefined;

// Configuration → Settings: a tab each, a page each on a phone. First one's own, then what is the same for everyone
export const settingsFor = (access: Access, app: boolean) => SETTINGS.filter(shownTo(access)).filter(t => app || !t.app);
const SETTINGS: NavItem[] = [
  { href: "/settings/visual", label: "Visual", icon: SunMoon },
  { href: "/settings/notifications", label: "Notifications", icon: Bell, app: true },
  { href: "/settings/backup", label: "Backup", icon: DatabaseBackup, section: "backup" },
  { href: "/settings/timezone", label: "Timezone", icon: Clock, section: "timezone" },
];

// Pages below a page (not a tab) on a phone: their back button goes one level up and shows that page's title
export const PAGE_TITLES: Record<string, string> = {
  "/notifications": "Notifications",
  "/devices": "Devices",
  "/integrations": "Integrations",
  "/dashboards": "Dashboards",
  "/floorplans": "Floorplans",
  "/chat": "Chat",
  "/flows": "Flows",
  "/scenes": "Scenes",
  "/configuration": "Configuration",
  "/areas": "Areas",
  "/zones": "Zones",
  "/people": "People",
  "/settings": "Settings",
  "/settings/timezone": "Timezone",
  "/connect": "Connect",
  "/connect/m365": "Microsoft 365",
};

// A person's and a group's page go back to the tab of Security they are listed in
export const PAGE_PARENTS: Record<string, { href: string; label: string }> = {
  "/security/users": { href: "/security", label: "Security" },
  "/security/groups": { href: "/security?tab=groups", label: "Security" },
};
