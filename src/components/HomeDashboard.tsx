"use client";

import { Pencil } from "lucide-react";
import { PageTop, TopButton } from "@/components/ui/page-top";
import { useMay } from "@/components/AccessProvider";
import { Kiosk, type KioskState } from "@/components/dashboards/Kiosk";
import { HomePicker, type HomeChoice } from "@/components/HomePicker";

// Home as one of the dashboards, live and working as on a wall screen
export function HomeDashboard({ choice, token, initial }: { choice: HomeChoice; token: string; initial: KioskState }) {
  const edit = useMay()("dashboards:edit");
  return (
    <>
      <PageTop title="Home" actions={<>
        {edit && <TopButton icon={Pencil} label="Edit" href={`/dashboards/${choice.current!.number}`} />}
        <HomePicker {...choice} />
      </>} />
      <Kiosk key={token} token={token} initial={initial} embedded />
    </>
  );
}
