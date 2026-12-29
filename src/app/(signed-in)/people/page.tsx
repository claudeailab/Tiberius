import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { PeopleScreen } from "@/components/location/PeoplePage";

export default async function Page() {
  return <div className={pageWrapper}><PeopleScreen {...await opened("people")} /></div>;
}
