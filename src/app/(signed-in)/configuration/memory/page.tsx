import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { MemoryScreen } from "@/components/ai/MemoryPage";

export default async function Page() {
  return <div className={pageWrapper}><MemoryScreen {...await opened("memory")} /></div>;
}
