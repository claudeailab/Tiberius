import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { VariablesScreen } from "@/components/automations/VariablesPage";

export default async function Page() {
  return <div className={pageWrapper}><VariablesScreen {...await opened("variables")} /></div>;
}
