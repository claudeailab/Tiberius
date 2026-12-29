import { listMemory } from "@/lib/ai-chat/memory";
import { requireAccess } from "@/lib/auth";
import { pageWrapper } from "@/lib/ui-conventions";
import { MemoryPage } from "@/components/ai/MemoryPage";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireAccess("dashboards:edit");
  return <div className={pageWrapper}><MemoryPage place="dashboard" initial={await listMemory("dashboard")} /></div>;
}
