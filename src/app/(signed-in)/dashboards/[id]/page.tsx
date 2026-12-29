import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAccess } from "@/lib/auth";
import { getAddresses } from "@/lib/dashboards/access";
import { dashboardByNumber, linkNumbers, versionOf } from "@/lib/dashboards/store";
import { getTalk } from "@/lib/ai-chat/talks";
import { connectedAis } from "@/lib/integrations/ai";
import { kioskState } from "@/lib/dashboards/kiosk";
import { may } from "@/lib/permissions";
import { dashboardPage } from "@/lib/ui-conventions";
import { DashboardView } from "@/components/dashboards/DashboardView";
import { DashboardEditor } from "@/components/dashboards/DashboardEditor";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { access } = await requireAccess("dashboards");
  const d = await dashboardByNumber((await params).id);
  if (!d) notFound();
  if (!may(access, "dashboards:edit")) return <div className={dashboardPage}><DashboardView name={d.name} token={d.token} initial={await kioskState(d)} /></div>;
  const { id, name, layout, updatedAt } = d;
  const [numbers, addresses, said, ais] = await Promise.all([linkNumbers(), headers().then(getAddresses), getTalk("dashboard", id), connectedAis("dashboard")]);
  // Reopened with Back or Forward: the editor starts again from what is saved now, never from an older layout
  return <DashboardEditor key={JSON.stringify([id, name, layout, said.length, said.at(-1)?.text])} initial={{ id, name, layout, updatedAt, version: versionOf(name, layout), number: numbers[id], addresses }} said={said} ais={ais} />;
}
