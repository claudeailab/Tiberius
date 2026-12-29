import { House, MonitorSmartphone } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { homeChoices, homeOf } from "@/lib/dashboards/home";
import { kioskState } from "@/lib/dashboards/kiosk";
import { getDashboard, linkNumbers } from "@/lib/dashboards/store";
import { openDevices } from "@/lib/integrations";
import { listAreas } from "@/lib/location/areas";
import { listScenes } from "@/lib/automations/scenes";
import { may } from "@/lib/permissions";
import { dashboardPage, pageTitle, pageWrapper } from "@/lib/ui-conventions";
import { HomeDashboard } from "@/components/HomeDashboard";
import { HomePage } from "@/components/HomePage";
import { EmptyState } from "@/components/ui/empty-state";

export default async function Page() {
  const user = await requireUser();
  // The page made from the areas is for who may see devices; anyone else has a dashboard: the one they chose, or the first
  const automatic = may(user.access, "devices", "areas"), shown = may(user.access, "dashboards");
  const [own, dashboards, areas] = await Promise.all([shown ? homeOf(user.id) : null, shown ? homeChoices() : [], automatic ? listAreas() : []]);
  const home = own ?? (!automatic && dashboards.length ? await getDashboard(dashboards[0].id) : null);
  const choice = { current: home && { id: home.id, number: (await linkNumbers())[home.id], name: home.name }, dashboards, automatic, rooms: areas.some(a => a.devices.length) };
  if (home) return <div className={dashboardPage}><HomeDashboard choice={choice} token={home.token} initial={await kioskState(home)} /></div>;
  if (!automatic) return (
    <div className={pageWrapper}>
      <h1 className={`${pageTitle} mb-4`}>Home</h1>
      {shown ? <EmptyState icon={MonitorSmartphone} title="No dashboards yet" description="The first one that is made shows here." />
        : <EmptyState icon={House} title={`Welcome, ${user.displayName || user.email}`} description="What you have access to is in the menu." />}
    </div>
  );
  const [scenes, devices] = await Promise.all([may(user.access, "scenes") ? listScenes() : [], openDevices()]);
  return (
    <div className={pageWrapper}>
      <HomePage devices={devices} areas={areas} scenes={scenes} choice={choice} />
    </div>
  );
}
