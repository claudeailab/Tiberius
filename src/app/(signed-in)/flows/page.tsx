import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { FlowsScreen } from "@/components/automations/FlowsList";

export default async function Page() {
  return <div className={pageWrapper}><FlowsScreen {...await opened("flows")} /></div>;
}
