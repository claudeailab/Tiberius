"use client";

import { PageTop } from "@/components/ui/page-top";
import { Kiosk, type KioskState } from "@/components/dashboards/Kiosk";

// A dashboard for who may use it but not change it: live, as on a wall screen
export function DashboardView({ name, token, initial }: { name: string; token: string; initial: KioskState }) {
  return (
    <>
      <PageTop title={name} back="/dashboards" />
      <Kiosk key={token} token={token} initial={initial} embedded />
    </>
  );
}
