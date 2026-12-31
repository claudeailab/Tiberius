import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { AiUsesScreen } from "@/components/ai/AiUsesPage";

export default async function Page() {
  return <div className={pageWrapper}><AiUsesScreen {...await opened("aiUses")} /></div>;
}
