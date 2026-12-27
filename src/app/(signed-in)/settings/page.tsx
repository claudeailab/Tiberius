import { requireUser } from "@/lib/auth";
import { fromApp } from "@/lib/from-app";
import { settingsFor } from "@/lib/nav";
import { pageTitle, pageWrapper } from "@/lib/ui-conventions";
import { ListRow, ListSection, ListTile } from "@/components/ui/inset-list";
import Visual from "./visual/page";

// Configuration → Settings: a phone gets the list of its pages, from md the first tab is open
export default async function Page() {
  const { isAdmin } = await requireUser(), app = await fromApp();
  return (
    <>
      <div className={`${pageWrapper} md:hidden`}>
        <h1 className={`${pageTitle} mb-4`}>Settings</h1>
        <ListSection>{settingsFor(isAdmin, app).map(t => <ListRow key={t.href} href={t.href} label={t.label} media={<ListTile icon={t.icon} />} />)}</ListSection>
      </div>
      <div className="contents max-md:hidden"><Visual /></div>
    </>
  );
}
