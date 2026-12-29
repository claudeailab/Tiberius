import { cn } from "@/lib/utils";

// A device that is still being asked how it is now: what stands beside it is its last known state. It takes the place of
// the device's state dot, or none at all (absolute), so nothing moves when it comes and goes
export function UpdatingDot({ className }: { className?: string }) {
  return <span role="img" aria-label="Updating" title="Updating" className={cn("inline-block shrink-0 animate-pulse rounded-full bg-brand", className ?? "h-2 w-2")} />;
}
