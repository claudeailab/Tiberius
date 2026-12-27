import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { fromApp } from "@/lib/from-app";
import { listIphones } from "@/lib/notifications/iphones";
import { notifyPrefs } from "@/lib/notifications/prefs";
import { pageWrapper } from "@/lib/ui-conventions";
import { NotificationSettings } from "@/components/configuration/NotificationSettings";
import { SettingsPage } from "@/components/configuration/SettingsPage";

// Only in the iPhone app: nothing else gets notifications
export default async function Page() {
  const user = await requireUser();
  if (!await fromApp()) notFound();
  const [devices, prefs] = await Promise.all([listIphones(user.id), notifyPrefs(user.id)]);
  return (
    <div className={pageWrapper}>
      <SettingsPage tab="Notifications" admin={user.isAdmin}>
        <NotificationSettings devices={devices} initial={prefs} />
      </SettingsPage>
    </div>
  );
}
