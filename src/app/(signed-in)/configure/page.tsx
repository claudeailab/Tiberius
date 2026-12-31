import { requireAccess } from "@/lib/auth";
import { automationTabs, NEEDS_CONFIGURE } from "@/lib/nav";
import { pageTitle, pageWrapper } from "@/lib/ui-conventions";
import { ListRow, ListSection, ListTile } from "@/components/ui/inset-list";
import Ai from "./ai-usage/page";
import Groups from "./groups/page";
import Instructions from "./ai-instructions/page";
import Memory from "./memory/page";
import Variables from "./variables/page";

const PAGES: Record<string, () => Promise<React.ReactNode>> = { "/configure/groups": Groups, "/configure/variables": Variables, "/configure/memory": Memory, "/configure/ai-usage": Ai, "/configure/ai-instructions": Instructions };

// Automations → Configure: a phone gets the list of its pages, from md the first tab is open
export default async function Page() {
  const { access } = await requireAccess(...NEEDS_CONFIGURE), tabs = automationTabs(access), First = PAGES[tabs[0].href];
  return (
    <>
      <div className={`${pageWrapper} md:hidden`}>
        <h1 className={`${pageTitle} mb-4`}>Configure</h1>
        <ListSection>{tabs.map(t => <ListRow key={t.href} href={t.href} label={t.label} media={<ListTile icon={t.icon} />} />)}</ListSection>
      </div>
      <div className="contents max-md:hidden"><First /></div>
    </>
  );
}
