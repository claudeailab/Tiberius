import { PastNoticesScreen } from "@/components/NoticesPage";
import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";

export default async function Page() {
  return <div className={pageWrapper}><PastNoticesScreen past {...await opened("notifications")} /></div>;
}
