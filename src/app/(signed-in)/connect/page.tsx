import { Mail, Settings } from "lucide-react";
import { requireAccess } from "@/lib/auth";
import { pageWrapper, pageInner } from "@/lib/ui-conventions";
import { PageHeader } from "@/components/ui/page-header";
import { ListSection, ListRow, ListTile } from "@/components/ui/inset-list";
import { DesktopConnect } from "@/components/configuration/DesktopConnect";

// Microsoft 365 and Email Settings: a phone opens each as its own page, from md they are the tabs of one card
export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [, { tab }] = await Promise.all([requireAccess("connect"), searchParams]);
  return (
    <div className={pageWrapper}>
      <div className={pageInner}>
        <PageHeader title="Connect" />
        <div className="md:hidden">
          <ListSection>
            <ListRow href="/connect/m365" label="Microsoft 365" media={<ListTile icon={Settings} />} />
            <ListRow href="/connect/email" label="Email Settings" media={<ListTile icon={Mail} />} />
          </ListSection>
        </div>
        <div className="max-md:hidden">
          <DesktopConnect tab={tab} />
        </div>
      </div>
    </div>
  );
}
