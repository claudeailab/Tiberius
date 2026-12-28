"use client";

import { useRouter } from "next/navigation";
import { Copy, Globe, House, Maximize } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy";
import type { Addresses } from "@/lib/dashboards/access";
import { cn } from "@/lib/utils";

// A dashboard's addresses, one press each: Local (opens without signing in on the internal network), Public (asks to sign
// in) and Open, which fills the screen (Kiosk goes back here when that ends). In its editor and on its card in the list. `label`: when the words are shown
export function DashboardLinks({ name, number, addresses, className, label, openClassName }: { name: string; number: number; addresses: Addresses; className?: string; label?: string; openClassName?: string }) {
  const router = useRouter();
  // A browser fills the screen only for a press, and only the page that was pressed: the dashboard opens in this one. Where
  // it can't (an iPhone), or with a key held for another tab, it opens like any link
  async function open(e: React.MouseEvent) {
    if (!document.fullscreenEnabled || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    await document.documentElement.requestFullscreen().catch(() => {});
    router.push(`/kiosk/${number}`);
  }
  async function copy(kind: "Local" | "Public", origin: string | null) {
    if (!origin) { toast.error(kind === "Public" ? "The public address isn't known yet: open Tiberius there once" : "This server's address on the internal network couldn't be found"); return; }
    if (await copyText(`${origin}/kiosk/${number}`)) toast.success(`${kind} link copied`, { description: `${origin}/kiosk/${number}` }); else toast.error(`Couldn't copy: ${origin}/kiosk/${number}`);
  }
  const all = [{ kind: "Local", icon: House, origin: addresses.local, hint: "opens without signing in on the internal network" }, { kind: "Public", icon: Globe, origin: addresses.public, hint: "asks to sign in" }] as const;
  return (
    <>
      {all.map(l => (
        <Button key={l.kind} variant="outline" onClick={() => copy(l.kind, l.origin)} aria-label={`Copy ${l.kind.toLowerCase()} link of ${name}`} title={`Copy the ${l.kind.toLowerCase()} link: ${l.hint}`} className={cn("gap-1.5", className)}>
          <l.icon className="h-4 w-4 shrink-0" /><span className={label}>{l.kind}</span><Copy className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground max-sm:hidden", label)} />
        </Button>
      ))}
      <Button asChild variant="outline" size="icon" className={cn("h-9 w-9", openClassName)}><a href={`/kiosk/${number}`} target="_blank" rel="noopener" onClick={open} aria-label={`Open ${name} full screen`} title="Open full screen"><Maximize className="h-4 w-4" /></a></Button>
    </>
  );
}
