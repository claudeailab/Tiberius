import { requireAccess } from "@/lib/auth";
import { instructions } from "@/lib/ai-chat/instructions";
import { INSTRUCTIONS_NEED } from "@/lib/nav";
import { pageWrapper, rowCard } from "@/lib/ui-conventions";
import { ConfigurationTop } from "@/components/automations/ConfigurationTop";
import { AiInstructions } from "@/components/configuration/AiInstructions";

// Everything Tiberius tells an AI, for everyone who uses it
export default async function Page() {
  await requireAccess(...INSTRUCTIONS_NEED);
  return (
    <div className={pageWrapper}>
      <ConfigurationTop open="AI Instructions" />
      <div data-plain="phone" className={rowCard}><AiInstructions topics={instructions()} /></div>
    </div>
  );
}
