import { opened } from "@/lib/pages";
import { pageWrapper, pageInner } from "@/lib/ui-conventions";
import { SecurityScreen } from "@/components/security/SecurityPage";

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [page, { tab }] = await Promise.all([opened("security"), searchParams]);
  return (
    <div className={pageWrapper}>
      <div className={pageInner}>
        <SecurityScreen {...page} tab={tab === "groups" ? "groups" : "users"} />
      </div>
    </div>
  );
}
