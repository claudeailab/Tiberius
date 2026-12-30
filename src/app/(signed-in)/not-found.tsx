import { NotFound } from "@/components/NotFound";
import { PageTop } from "@/components/ui/page-top";
import { pageWrapper } from "@/lib/ui-conventions";

export default function Page() {
  return <div className={pageWrapper}><PageTop title="Not found" /><NotFound /></div>;
}
