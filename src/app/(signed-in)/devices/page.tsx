import { requireAccess } from "@/lib/auth";
import { openDevices } from "@/lib/integrations";
import { listAreas } from "@/lib/location/areas";
import { pageWrapper } from "@/lib/ui-conventions";
import { DevicesPage } from "@/components/integrations/DevicesPage";

export default async function Page() {
  await requireAccess("devices");
  const [devices, areas] = await Promise.all([openDevices(), listAreas()]);
  return (
    // Full width: the device table has many columns and can hold hundreds of rows
    <div className={pageWrapper}>
      <DevicesPage devices={devices} areas={areas} />
    </div>
  );
}
