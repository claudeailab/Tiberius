import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { GroupsScreen } from "@/components/automations/GroupsPage";

export default async function Page() {
  return <div className={pageWrapper}><GroupsScreen {...await opened("groups")} /></div>;
}
