"use client";

import { House, MonitorSmartphone } from "lucide-react";
import type { PageData } from "@/lib/pages";
import { dashboardPage, pageTitle, pageWrapper } from "@/lib/ui-conventions";
import { HomeDashboard } from "@/components/HomeDashboard";
import { HomePage } from "@/components/HomePage";
import { paged } from "@/components/paged";
import { EmptyState } from "@/components/ui/empty-state";

// Home: a dashboard, the page made from the areas, or a word to who may see neither
function Home(page: PageData<"home">) {
  if (page.shows === "dashboard") return <div className={dashboardPage}><HomeDashboard {...page} /></div>;
  if (page.shows === "areas") return <div className={pageWrapper}><HomePage {...page} /></div>;
  return (
    <div className={pageWrapper}>
      <h1 className={`${pageTitle} mb-4`}>Home</h1>
      {page.dashboards ? <EmptyState icon={MonitorSmartphone} title="No dashboards yet" description="The first dashboard shows here once someone makes it." />
        : <EmptyState icon={House} title={`Welcome, ${page.name}`} description="Open what you need from the menu." />}
    </div>
  );
}

export const HomeScreen = paged("home", Home, "Home", pageWrapper);
