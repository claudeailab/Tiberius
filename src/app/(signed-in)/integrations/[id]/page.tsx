import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireAccess } from "@/lib/auth";
import { integrations } from "@/lib/db/schema";
import { may } from "@/lib/permissions";
import { idOf } from "@/lib/numbers";
import { getIntegration, isAlone, summarize } from "@/lib/integrations/store";
import { listed } from "@/lib/integrations/listed";
import { pageWrapper } from "@/lib/ui-conventions";
import { openIntegration } from "@/lib/integrations";
import { isAiIntegration, savedAi } from "@/lib/integrations/ai";
import { isEars, savedSpeech } from "@/lib/integrations/speech";
import { isRest, lastOf } from "@/lib/integrations/rest";
import { isSms } from "@/lib/integrations/smsto";
import { RestDetail } from "@/components/integrations/RestDetail";
import { SmsDetail } from "@/components/integrations/SmsDetail";
import { composeToken, isComposeToken } from "@/lib/companion/token";
import { getAddresses } from "@/lib/dashboards/access";
import { CompanionDetail } from "@/components/integrations/CompanionDetail";
import { SpeechDetail } from "@/components/integrations/SpeechDetail";
import { AiDetail } from "@/components/integrations/AiDetail";
import { IntegrationsList } from "@/components/integrations/IntegrationsList";
import { PROVIDERS } from "@/lib/integrations/types";
import { IntegrationDetail } from "@/components/integrations/IntegrationDetail";

export const dynamic = "force-dynamic";

export default async function IntegrationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ signin?: string }> }) {
  const { access } = await requireAccess("integrations"), edit = may(access, "integrations:edit");
  const [{ id }, { signin }] = await Promise.all([params, searchParams]);
  // /integrations/<platform>: its accounts, when there are several
  const platform = PROVIDERS.find(p => p.key === id);
  if (platform) {
    const all = (await listed()).filter(i => i.provider === platform.key);
    if (all.length < 2) redirect(all.length ? `/integrations/${all[0].number}` : "/integrations");
    return <div className={pageWrapper}><IntegrationsList key={platform.key} integrations={all} platform={platform.key} /></div>;
  }
  const integration = await getIntegration(await idOf(integrations, id));
  if (!integration) notFound();
  const alone = await isAlone(integration);
  // Companion is at home too: the address of the internal network, which needs no sign-in on the way
  const at = integration.config.provider === "companion" ? await getAddresses(await headers()) : null;
  return (
    // Full width: the device cards fill as many columns as fit
    <div className={pageWrapper}>
      {isAiIntegration(integration) ? <AiDetail key={integration.id} alone={alone} initial={await savedAi(integration)} />
        : isEars(integration) ? <SpeechDetail key={integration.id} initial={await savedSpeech(integration)} />
        : isSms(integration) ? <SmsDetail key={integration.id} initial={summarize(integration)} saved={edit ? integration.config.people : []} />
        : isRest(integration) ? <RestDetail key={integration.id} alone={alone} initial={summarize(integration)} info={{ requests: edit ? integration.config.requests : integration.config.requests.map(({ id, name, method, path }) => ({ id, name, method, path })), last: lastOf(integration) }} />
        : at ? <CompanionDetail key={integration.id} initial={summarize(integration)} address={at.local ?? at.public ?? ""} fixed={edit && integration.config.provider === "companion" && isComposeToken(integration.config.hash) ? composeToken() : null} />
        : <IntegrationDetail key={integration.id} alone={alone} devices={openIntegration(integration)} signin={signin === "ok" || signin === "failed" || signin === "address" ? signin : undefined} />}
    </div>
  );
}
