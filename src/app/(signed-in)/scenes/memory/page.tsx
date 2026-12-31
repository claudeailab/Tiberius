import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { SceneMemoryScreen } from "@/components/ai/MemoryPage";

export default async function Page() {
  return <div className={pageWrapper}><SceneMemoryScreen {...await opened("sceneMemory")} /></div>;
}
