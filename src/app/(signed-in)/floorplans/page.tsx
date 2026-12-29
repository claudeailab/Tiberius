import { requireAccess } from "@/lib/auth";
import { listFloorplans } from "@/lib/floorplan/store";
import { FloorplansList } from "@/components/floorplan/FloorplansList";

export const dynamic = "force-dynamic";

export default async function FloorplansPage() {
  await requireAccess("floorplans");
  const plans = (await listFloorplans()).map(({ id, number, name, imageId, items }) => ({ id, number, name, imageId, placed: items.length }));
  return <FloorplansList plans={plans} />;
}
