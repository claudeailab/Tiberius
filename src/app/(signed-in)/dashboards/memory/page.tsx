import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { DashboardMemoryScreen } from "@/components/ai/MemoryPage";

export default async function Page() {
  return <div className={pageWrapper}><DashboardMemoryScreen {...await opened("dashboardMemory")} /></div>;
}
