import { notFound } from "next/navigation";
import { requireAccess } from "@/lib/auth";
import { devicesAsKnown } from "@/lib/integrations";
import { listAreas } from "@/lib/location/areas";
import { pageWrapper } from "@/lib/ui-conventions";
import { AreaPage } from "@/components/location/AreaPage";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireAccess("areas");
  const [{ id }, areas, devices] = await Promise.all([params, listAreas(), devicesAsKnown()]);
  const area = areas.find(a => String(a.number) === id);
  if (!area) notFound();
  return (
    <div className={pageWrapper}>
      <AreaPage key={area.id} initial={area} areas={areas} devices={devices} />
    </div>
  );
}
