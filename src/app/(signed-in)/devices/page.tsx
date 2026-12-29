import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { DevicesScreen } from "@/components/integrations/DevicesPage";

export default async function Page() {
  return <div className={pageWrapper}><DevicesScreen {...await opened("devices")} /></div>;
}
