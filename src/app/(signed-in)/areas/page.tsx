import { requireAccess } from "@/lib/auth";
import { openDevices } from "@/lib/integrations";
import { listAreas } from "@/lib/location/areas";
import { pageWrapper } from "@/lib/ui-conventions";
import { AreasList } from "@/components/location/AreasList";

export const dynamic = "force-dynamic";

export default async function AreasPage() {
  await requireAccess("areas");
  const [areas, devices] = await Promise.all([listAreas(), openDevices()]);
  return (
    <div className={pageWrapper}>
      <AreasList areas={areas} devices={devices} />
    </div>
  );
}
