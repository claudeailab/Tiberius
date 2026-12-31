"use client";

import Link from "next/link";
import { useMay } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import type { FlowCounts } from "@/lib/automations/flow-parts";
import { fetchWhole } from "@/lib/nav";

const TABS = [{ key: "flows", href: "/flows", label: "Flows" }, { key: "groups", href: "/flows/groups", label: "Groups" }, { key: "variables", href: "/flows/variables", label: "Variables" }] as const;

// Below the title of Flows, Groups and Variables: what flows share is beside them, not only inside a card
export function FlowTabs({ open, counts }: { open: keyof FlowCounts; counts: FlowCounts }) {
  if (!useMay()("flows:edit")) return null;
  return (
    <nav aria-label="Flows" className="mb-3 flex flex-wrap gap-1.5">
      {TABS.map(t => (
        <Button key={t.key} asChild size="sm" variant={t.key === open ? "default" : "outline"} className="rounded-full">
          <Link href={t.href} prefetch={fetchWhole(t.href)} aria-current={t.key === open ? "page" : undefined}>{t.label}{counts[t.key] > 0 && <span className="ml-1.5 tabular-nums opacity-75">{counts[t.key]}</span>}</Link>
        </Button>
      ))}
    </nav>
  );
}
