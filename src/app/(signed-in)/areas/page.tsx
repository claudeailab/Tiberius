import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { AreasScreen } from "@/components/location/AreasList";

export default async function Page() {
  return <div className={pageWrapper}><AreasScreen {...await opened("areas")} /></div>;
}
