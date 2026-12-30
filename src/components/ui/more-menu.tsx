"use client";

import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { menuContent, menuItem } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

export interface MoreItem { label: string; icon: React.ElementType; onSelect: () => void; bad?: boolean }

// What a page's header offers but is seldom used (edit, duplicate, delete), each by its name, behind one button at the end of
// the line. What the page is for keeps a button of its own, with its word
export function MoreMenu({ items, of, loading }: { items: MoreItem[]; of: string; loading?: boolean }) {
  if (!items.length) return null;
  return (
    <DropdownMenuPrimitive.Root modal={false}>
      <DropdownMenuPrimitive.Trigger asChild><Button variant="outline" size="icon" loading={loading} aria-label={`More for ${of}`} title="More" className="h-9 w-9 shrink-0 max-md:h-9 max-md:w-9"><Ellipsis className="h-4 w-4" /></Button></DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content align="end" sideOffset={4} collisionPadding={16} className={cn(menuContent, "min-w-44")}>
          {items.map(i => <DropdownMenuPrimitive.Item key={i.label} onSelect={i.onSelect} className={cn(menuItem, "max-md:py-2.5", i.bad && "text-destructive")}><i.icon className="h-4 w-4" />{i.label}</DropdownMenuPrimitive.Item>)}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}
