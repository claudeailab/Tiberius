import { requireAccess } from "@/lib/auth";
import { devices } from "@/lib/integrations/hub";
import { listIntegrations, summarize } from "@/lib/integrations/store";
import { pageWrapper } from "@/lib/ui-conventions";
import { IntegrationsList } from "@/components/integrations/IntegrationsList";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  await requireAccess("integrations");
  const integrations = (await listIntegrations()).map(i => {
    const found = devices(i.id)?.devices ?? [];
    return { ...summarize(i), ...(found.length === 1 ? { onlyDevice: found[0].id } : {}) };
  });
  return (
    // Full width: the cards fill as many columns as fit
    <div className={pageWrapper}>
      <IntegrationsList integrations={integrations} />
    </div>
  );
}
