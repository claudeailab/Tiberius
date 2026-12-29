import { opened } from "@/lib/pages";
import { pageWrapper } from "@/lib/ui-conventions";
import { SettingsPage } from "@/components/configuration/SettingsPage";
import { VisualScreen } from "@/components/configuration/VisualScreen";

export default async function Page() {
  return (
    <div className={pageWrapper}>
      <SettingsPage tab="Visual">
        <VisualScreen {...await opened("visual")} />
      </SettingsPage>
    </div>
  );
}
