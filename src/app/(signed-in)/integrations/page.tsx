import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { IntegrationsScreen } from "@/components/integrations/IntegrationsList";

export default async function Page() {
  return <div className={pageWrapper}><IntegrationsScreen {...await opened("integrations")} /></div>;
}
