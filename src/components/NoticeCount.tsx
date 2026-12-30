"use client";

import { useLive } from "@/lib/live-client";
import { rowsOf } from "@/lib/notifications/rows";
import { readPage, useKnownPage } from "@/lib/page-memory";
import { cn } from "@/lib/utils";

// How many notifications there are now, beside the bell: red when something is wrong, blue for updates alone
export function NoticeCount({ className }: { className?: string }) {
  const now = rowsOf(useKnownPage("notifications")?.now ?? []);
  useLive("notices", () => { readPage("notifications"); });
  if (!now.length) return null;
  return (
    <span className={cn("flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-[0.6875rem] font-semibold tabular-nums text-white", now.some(([n]) => n.area !== "update") ? "bg-red-600" : "bg-blue-600", className)}>
      {now.length > 99 ? "99+" : now.length}<span className="sr-only"> now</span>
    </span>
  );
}
