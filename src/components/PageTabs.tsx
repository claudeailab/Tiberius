"use client";

import Link from "next/link";
import { useMay } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import type { MemoryPlace } from "@/lib/ai-chat/types";
import { fetchWhole } from "@/lib/nav";

const MEMORY = { key: "memory", label: "Memory" } as const;
const TABS = {
  flow: [{ key: "list", label: "Flows", href: "/flows" }, { key: "groups", label: "Groups", href: "/flows/groups" }, { key: "variables", label: "Variables", href: "/flows/variables" }, { ...MEMORY, href: "/flows/memory" }],
  scene: [{ key: "list", label: "Scenes", href: "/scenes" }, { ...MEMORY, href: "/scenes/memory" }],
  dashboard: [{ key: "list", label: "Dashboards", href: "/dashboards" }, { ...MEMORY, href: "/dashboards/memory" }],
} as const;
export type TabKey = "list" | "groups" | "variables" | "memory";
// memory null: no AI is connected and nothing is remembered, so it has no tab
export type TabCounts = Partial<Record<TabKey, number | null>>;

// Below the title of Flows, Scenes and Dashboards: everything that belongs to them, each on a tab, none on a button of its own
export function PageTabs({ place, open, counts }: { place: MemoryPlace; open: TabKey; counts: TabCounts }) {
  const may = useMay()(`${place}s:edit`), tabs = TABS[place].filter(t => t.key === open || t.key !== "memory" || counts.memory != null);
  if (!may || tabs.length < 2) return null;
  return (
    <nav aria-label={TABS[place][0].label} className="mb-3 flex flex-wrap gap-1.5">
      {tabs.map(t => (
        <Button key={t.key} asChild size="sm" variant={t.key === open ? "default" : "outline"} className="rounded-full">
          <Link href={t.href} prefetch={fetchWhole(t.href)} aria-current={t.key === open ? "page" : undefined}>{t.label}{!!counts[t.key] && <span className="ml-1.5 tabular-nums opacity-75">{counts[t.key]}</span>}</Link>
        </Button>
      ))}
    </nav>
  );
}
