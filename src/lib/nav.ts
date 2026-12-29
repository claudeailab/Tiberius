import { Bell, Cable, ClipboardList, Clock, DatabaseBackup, Cpu, House, LayoutDashboard, Map, MonitorSmartphone, MapPin, Palette, PlugZap, Settings, ShieldCheck, SunMoon, UsersRound, Workflow } from "lucide-react";

import { may, type Access, type Section } from "@/lib/permissions";

export interface NavItem { href: string; label: string; icon: React.ElementType; exact?: boolean; section?: Section; app?: boolean }   // section: only who has it sees it, and its page lets in nobody else. app: only in the iPhone app

// The first page: the house as it is now
export const HOME: NavItem = { href: "/", label: "Home", icon: LayoutDashboard, exact: true };

const shownTo = (access: Access) => (item: NavItem) => !item.section || may(access, item.section);

// The sections of the desktop sidebar, and of the Management tab's grouped list on a phone
export const sectionsFor = (access: Access) => SECTIONS.map(s => ({ ...s, items: s.items.filter(shownTo(access)) })).filter(s => s.items.length);
const SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: "Management", items: [
      { href: "/devices", label: "Devices", icon: Cpu, section: "devices" },
      { href: "/integrations", label: "Integrations", icon: PlugZap, section: "integrations" },
      { href: "/dashboards", label: "Dashboards", icon: MonitorSmartphone, section: "dashboards" },
      { href: "/floorplans", label: "Floorplans", icon: Map, section: "floorplans" },
    ],
  },
  {
    title: "Automations", items: [
      { href: "/flows", label: "Flows", icon: Workflow, section: "flows" },
      { href: "/scenes", label: "Scenes", icon: Palette, section: "scenes" },
    ],
  },
  {
    title: "Location", items: [
      { href: "/areas", label: "Areas", icon: House, section: "areas" },
      { href: "/zones", label: "Zones", icon: MapPin, section: "zones" },
      { href: "/people", label: "People", icon: UsersRound, section: "people" },
    ],
  },
  {
    title: "Configuration", items: [
      { href: "/audit", label: "Audit", icon: ClipboardList, section: "audit" },
      { href: "/connect", label: "Connect", icon: Cable, section: "connect" },
      { href: "/security", label: "Security", icon: ShieldCheck, section: "security" },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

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
  "/devices": "Devices",
  "/integrations": "Integrations",
  "/dashboards": "Dashboards",
  "/floorplans": "Floorplans",
  "/flows": "Flows",
  "/scenes": "Scenes",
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
