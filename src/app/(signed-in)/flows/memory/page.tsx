import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { FlowMemoryScreen } from "@/components/ai/MemoryPage";

export default async function Page() {
  return <div className={pageWrapper}><FlowMemoryScreen {...await opened("flowMemory")} /></div>;
}
