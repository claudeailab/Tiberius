"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { Kiosk, type KioskState } from "@/components/dashboards/Kiosk";
import { pageTitle } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

// A dashboard for who may use it but not change it: live, as on a wall screen
export function DashboardView({ name, token, initial }: { name: string; token: string; initial: KioskState }) {
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/dashboards" className={cn(buttonVariants({ variant: "outline" }), "max-md:hidden")}><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Link>
        <h1 className={cn(pageTitle, "min-w-0 wrap-break-word")}>{name}</h1>
      </div>
      <Kiosk key={token} token={token} initial={initial} embedded />
    </>
  );
}
