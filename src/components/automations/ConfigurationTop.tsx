"use client";

import Link from "next/link";
import { useAccess } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import { PageTop } from "@/components/ui/page-top";
import { automationTabs, fetchWhole } from "@/lib/nav";

// The top of a page of Automations → Configuration: what flows, scenes and dashboards share, and what the AI goes by, each on
// a tab beside the title. A phone has a page for each instead, opened from the list, with its own name as the title
export function ConfigurationTop({ open, actions }: { open: string; actions?: React.ReactNode }) {
  const tabs = automationTabs(useAccess());
  return (
    <PageTop title={<><span className="md:hidden">{open}</span><span className="max-md:hidden">Configuration</span></>} actions={actions} tabs={
      <nav aria-label="Configuration" className="flex flex-wrap gap-1.5">
        {tabs.map(t => (
          <Button key={t.href} asChild variant={t.label === open ? "default" : "outline"} className="rounded-full">
            <Link href={t.href} prefetch={fetchWhole(t.href)} aria-current={t.label === open ? "page" : undefined}>{t.label}</Link>
          </Button>
        ))}
      </nav>
    } />
  );
}
