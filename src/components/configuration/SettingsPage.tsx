"use client";

import Link from "next/link";
import { useInApp } from "@/lib/iphone-app";
import { useAccess } from "@/components/AccessProvider";
import { settingsFor } from "@/lib/nav";
import { useNavPath } from "@/lib/use-nav-path";
import { pageInner, pageTitle, rowCard, tabBar, tabItem, tabList } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

// A page of Configuration → Settings. From md: one card like Connect's, its tabs (each with its own address) on the
// first row. A phone has a page per tab instead, opened from the
// list: its title is the tab's name, and what is in it are cards of their own (data-plain="md"). wide: as wide as the screen, for long texts
export function SettingsPage({ tab, wide, children }: { tab: string; wide?: boolean; children: React.ReactNode }) {
  const { path, press } = useNavPath();
  const tabs = settingsFor(useAccess(), useInApp()), open = tabs.find(t => path.startsWith(t.href)) ?? tabs[0];
  return (
    <div className={cn(!wide && pageInner)}>
      <h1 className={cn(pageTitle, "mb-4 md:hidden")}>{tab}</h1>
      <h1 className={cn(pageTitle, "mb-4 max-md:hidden")}>Settings</h1>
      <div data-plain="phone" className={rowCard}>
        <div className={tabBar}>
          <nav aria-label="Settings" className={cn(tabList, "max-md:hidden")}>
            {tabs.map(t => (
              <Link key={t.href} href={t.href} prefetch onClick={press(t.href)} aria-current={t === open ? "page" : undefined} data-state={t === open ? "active" : "inactive"} className={tabItem}>{t.label}</Link>
            ))}
          </nav>
        </div>
        {children}
      </div>
    </div>
  );
}
