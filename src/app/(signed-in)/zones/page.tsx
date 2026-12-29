import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { ZonesScreen } from "@/components/location/ZonesPage";

export default async function Page() {
  return <div className={pageWrapper}><ZonesScreen {...await opened("zones")} /></div>;
}
