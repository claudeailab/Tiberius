import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { DashboardsScreen } from "@/components/dashboards/DashboardsList";

export default async function Page() {
  return <div className={pageWrapper}><DashboardsScreen {...await opened("dashboards")} /></div>;
}
