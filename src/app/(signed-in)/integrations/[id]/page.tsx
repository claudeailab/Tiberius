import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAccess } from "@/lib/auth";
import { integrations } from "@/lib/db/schema";
import { may } from "@/lib/permissions";
import { idOf } from "@/lib/numbers";
import { getIntegration, summarize } from "@/lib/integrations/store";
import { pageWrapper } from "@/lib/ui-conventions";
import { isAiIntegration, savedAi } from "@/lib/integrations/ai";
import { isElevenLabs, savedElevenLabs } from "@/lib/integrations/elevenlabs";
import { composeToken, isComposeToken } from "@/lib/companion/token";
import { getAddresses } from "@/lib/dashboards/access";
import { CompanionDetail } from "@/components/integrations/CompanionDetail";
import { ElevenLabsDetail } from "@/components/integrations/ElevenLabsDetail";
import { AiDetail } from "@/components/integrations/AiDetail";
import { IntegrationDetail } from "@/components/integrations/IntegrationDetail";

export const dynamic = "force-dynamic";

export default async function IntegrationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ signin?: string }> }) {
  const { access } = await requireAccess("integrations"), edit = may(access, "integrations:edit");
  const [{ id }, { signin }] = await Promise.all([params, searchParams]);
  const integration = await getIntegration(await idOf(integrations, id));
  if (!integration) notFound();
  // Companion is at home too: the address of the internal network, which needs no sign-in on the way
  const at = integration.config.provider === "companion" ? await getAddresses(await headers()) : null;
  return (
    // Full width: the device cards fill as many columns as fit
    <div className={pageWrapper}>
      {isAiIntegration(integration) ? <AiDetail key={integration.id} initial={await savedAi(integration)} />
        : isElevenLabs(integration) ? <ElevenLabsDetail key={integration.id} initial={await savedElevenLabs(integration)} />
        : at ? <CompanionDetail key={integration.id} initial={summarize(integration)} address={at.local ?? at.public ?? ""} fixed={edit && integration.config.provider === "companion" && isComposeToken(integration.config.hash) ? composeToken() : null} />
        : <IntegrationDetail key={integration.id} initial={summarize(integration)} signin={signin === "ok" || signin === "failed" || signin === "address" ? signin : undefined} />}
    </div>
  );
}
