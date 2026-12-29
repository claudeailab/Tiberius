"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { useMay } from "@/components/AccessProvider";
import { buttonVariants } from "@/components/ui/button-variants";
import { Kiosk, type KioskState } from "@/components/dashboards/Kiosk";
import { HomePicker, type HomeChoice } from "@/components/HomePicker";
import { pageTitle } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

// Home as one of the dashboards, live and working as on a wall screen
export function HomeDashboard({ choice, token, initial }: { choice: HomeChoice; token: string; initial: KioskState }) {
  const edit = useMay()("dashboards:edit");
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className={cn(pageTitle, "mr-auto")}>Home</h1>
        {edit && <Link href={`/dashboards/${choice.current!.number}`} className={buttonVariants({ variant: "outline" })}><Pencil className="mr-1.5 h-4 w-4" />Edit</Link>}
        <HomePicker {...choice} />
      </div>
      <Kiosk key={token} token={token} initial={initial} embedded />
    </>
  );
}
