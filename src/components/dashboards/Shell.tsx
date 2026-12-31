import { cn } from "@/lib/utils";

// The card's frame: sizes inside follow its own size (container query units), so a card reads the same in the
// editor and on a wall screen of any size. A colour tints it lightly; text keeps the text colours.
// Each card sets one font size from its width and height, so that its content fills it, and everything inside is in em.
// Parts that a small card has no room for are left out (the @container variants), never cut off.
export function Shell({ color, background, className, children }: { color?: string | null; background?: string; className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn("ui-card relative flex h-full [container-type:size] min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-edge bg-card shadow-xs", className)}
      style={background ? { background } : color ? { background: `color-mix(in oklch, ${color} 16%, var(--color-card))` } : undefined}
    >
      {children}
    </div>
  );
}

export const pad = "p-[clamp(0.1875rem,min(4cqi,7cqh),0.875rem)]";
