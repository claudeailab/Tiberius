import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { pageTitle } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

// The top of every page, always the same: Back (a computer; a phone has it in its title bar), the title, what there is to say
// about it, and what can be done on the right. On a phone the words go under the title and the buttons are round icons.
// tabs: beside the title, not on a phone. back: where to, or what it does. Leading: before the title. long: words that need a line of their own until the screen is very wide
export function PageTop({ title, tabs, back, leading, long, children, actions, className }: {
  title: React.ReactNode; tabs?: React.ReactNode; back?: string | (() => void) | React.ReactElement; leading?: React.ReactNode; long?: boolean; children?: React.ReactNode; actions?: React.ReactNode; className?: string;
}) {
  const label = <><ArrowLeft className="mr-1.5 h-4 w-4" />Back</>;
  return (
    <div className={cn("mb-4 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1", className)}>
      {typeof back === "string" ? <Button asChild variant="outline" className="max-md:hidden"><Link href={back}>{label}</Link></Button>
        : typeof back === "function" ? <Button variant="outline" onClick={back} className="max-md:hidden">{label}</Button> : back}
      {leading}
      <h1 className={cn(pageTitle, "min-w-0 wrap-break-word max-sm:flex-1")}>{title}</h1>
      {tabs && <div className="ml-1 min-w-0 max-md:hidden">{tabs}</div>}
      {children && <div className={cn("min-w-0 text-sm text-muted-foreground wrap-break-word", long ? "max-2xl:order-last max-2xl:w-full 2xl:flex-1" : "max-sm:order-last max-sm:w-full")}>{children}</div>}
      {actions && <div className="ml-auto flex min-h-9 shrink-0 items-center gap-2 empty:hidden">{actions}</div>}
    </div>
  );
}

// One of its buttons. icon: with its size left to this. tight: a round icon until the screen is wide, beside many tabs
export function TopButton({ icon: Icon, label, href, primary, tight, className, ...rest }: Omit<ButtonProps, "children" | "asChild"> & { icon: React.ElementType; label: string; href?: string; primary?: boolean; tight?: boolean }) {
  const look = cn(tight ? "max-xl:h-9 max-xl:w-9 max-xl:px-0" : "max-sm:h-9 max-sm:w-9 max-sm:px-0", className), inside = <><Icon className={cn("h-4 w-4", tight ? "xl:mr-1.5" : "sm:mr-1.5")} /><span className={tight ? "max-xl:hidden" : "max-sm:hidden"}>{label}</span></>;
  const variant = primary ? "default" as const : "outline" as const;
  return href ? <Button asChild variant={variant} className={look}><Link href={href} aria-label={label} title={rest.title ?? label}>{inside}</Link></Button>
    : <Button variant={variant} aria-label={label} title={label} className={look} {...rest}>{inside}</Button>;
}
