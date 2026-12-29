import { requireAccess } from "@/lib/auth";
import { listed } from "@/lib/integrations/listed";
import { pageWrapper } from "@/lib/ui-conventions";
import { IntegrationsList } from "@/components/integrations/IntegrationsList";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  await requireAccess("integrations");
  return (
    // Full width: the cards fill as many columns as fit
    <div className={pageWrapper}>
      <IntegrationsList integrations={await listed()} />
    </div>
  );
}
