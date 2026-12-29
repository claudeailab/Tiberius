import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { ScenesScreen } from "@/components/automations/ScenesList";

export default async function Page() {
  return <div className={pageWrapper}><ScenesScreen {...await opened("scenes")} /></div>;
}
