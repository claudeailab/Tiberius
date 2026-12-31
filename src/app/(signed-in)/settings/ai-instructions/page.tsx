import { requireUser } from "@/lib/auth";
import { instructions } from "@/lib/ai-chat/instructions";
import { pageWrapper } from "@/lib/ui-conventions";
import { AiInstructions } from "@/components/configuration/AiInstructions";
import { SettingsPage } from "@/components/configuration/SettingsPage";

// Everything Tiberius tells an AI, for everyone who uses it
export default async function Page() {
  await requireUser();
  return (
    <div className={pageWrapper}>
      <SettingsPage wide tab="AI Instructions">
        <AiInstructions topics={instructions()} />
      </SettingsPage>
    </div>
  );
}
