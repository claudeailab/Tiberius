import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { FloorplansScreen } from "@/components/floorplan/FloorplansList";

export default async function Page() {
  return <div className={pageWrapper}><FloorplansScreen {...await opened("floorplans")} /></div>;
}
