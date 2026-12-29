"use client";

import { useState } from "react";
import Link from "next/link";
import { BellOff, CircleArrowUp, CircleCheck, History, Siren, TriangleAlert, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { useDateTime } from "@/components/DateTimeProvider";
import { Pack } from "@/components/Pack";
import { paged } from "@/components/paged";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { readPage } from "@/lib/page-memory";
import type { Notice } from "@/lib/notifications/notices";
import { pageTitle, rowCard } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

const AREAS = [
  { area: "alert", title: "Alerts", icon: Siren, tone: "text-destructive" },
  { area: "problem", title: "Problems", icon: TriangleAlert, tone: "text-warning" },
  { area: "update", title: "Updates", icon: CircleArrowUp, tone: "text-brand" },
] as const;
const SIZES = [15, 30, 60];

async function dismiss(list: Notice[], dismissed: boolean) {
  const res = await fetch("/api/management/notices", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: list.map(n => n.id), dismissed }) }).catch(() => null);
  await readPage("notifications");
  if (!res?.ok) { toast.error("That didn't work. Try again"); return; }
  if (dismissed) toast.success(list.length === 1 ? `Dismissed: ${list[0].title}` : `${list.length} dismissed`, { action: { label: "Undo", onClick: () => dismiss(list, false) } });
}

// Notifications: what is so now in Alerts, Problems and Updates, and what was in the last 30 days in Earlier. A row opens what it
// is about
function NoticesPage({ now, earlier }: { now: Notice[]; earlier: Notice[] }) {
  const [page, setPage] = useState({ at: 1, size: SIZES[0] }), [busy, setBusy] = useState(false);
  const pages = Math.max(1, Math.ceil(earlier.length / page.size)), at = Math.min(page.at, pages);

  const cards = [
    ...AREAS.flatMap(({ area, title, icon, tone }) => {
      const list = now.filter(n => n.area === area);
      return list.length ? [{ key: area, wide: list.length > 6 ? 2 : 1, node: <Group title={title} icon={icon} tone={tone} count={list.length}>{list.map(n => <Row key={n.id} n={n} />)}</Group> }] : [];
    }),
    ...earlier.length ? [{ key: "earlier", wide: 3, node: (
      <Group title="Earlier" icon={History} tone="text-muted-foreground" footer={earlier.length > SIZES[0] && <Pagination sizes={SIZES} page={at} pages={pages} pageSize={page.size} onPage={n => setPage(x => ({ ...x, at: n }))} onPageSize={size => setPage({ at: 1, size })} />}>
        {earlier.slice((at - 1) * page.size, at * page.size).map(n => <Row key={n.id} n={n} past />)}
      </Group>
    ) }] : [],
  ];
  return (
    <>
      <div className="mb-4 flex min-h-9 items-center gap-3">
        <h1 className={cn(pageTitle, "min-w-0 flex-1")}>Notifications</h1>
        {now.length > 1 && <Button variant="outline" title="Dismiss All" loading={busy} onClick={async () => { setBusy(true); await dismiss(now, true); setBusy(false); }}><BellOff className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:sr-only">Dismiss All</span></Button>}
      </div>
      {!now.length && <div className={cn(cards.length && "mb-3")}><EmptyState icon={CircleCheck} title="All is well" description="Alerts, problems and updates show here." /></div>}
      <Pack className="gap-3" cards={cards} />
    </>
  );
}

function Group({ title, icon: Icon, tone, count, footer, children }: { title: string; icon: React.ElementType; tone: string; count?: number; footer?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={cn(rowCard, "@container")}>
      <h2 className="flex items-center gap-2 border-b px-3 py-2.5 text-sm font-semibold"><Icon className={cn("h-4 w-4 shrink-0", tone)} />{title}{count !== undefined && <span className="ml-auto font-normal tabular-nums text-muted-foreground">{count}</span>}</h2>
      <ul className="grid grid-cols-1 gap-x-6 @2xl:grid-cols-2">{children}</ul>
      {footer && <div className="px-3 pb-3">{footer}</div>}
    </section>
  );
}

function Row({ n, past }: { n: Notice; past?: boolean }) {
  const { formatRecent } = useDateTime(), away = /^https:/.test(n.href), Icon = AREAS.find(a => a.area === n.area)!.icon;
  const link = "block wrap-anywhere text-sm font-medium after:absolute after:inset-0";
  return (
    <li className="relative -mt-px flex items-start gap-2.5 border-t px-3 py-2.5 transition-colors hover:bg-accent/40">
      {past && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
      <span className="min-w-0 flex-1">
        {away ? <a href={n.href} target="_blank" rel="noreferrer" className={link}>{n.title}</a> : <Link href={n.href} className={link}>{n.title}</Link>}
        <span className="block wrap-anywhere text-xs text-muted-foreground">{n.body}</span>
        <span className="block text-xs text-muted-foreground">{!past ? `Since ${formatRecent(n.since)}` : n.ended ? `${formatRecent(n.since)}, over ${formatRecent(n.ended)}` : `${formatRecent(n.since)}, dismissed`}</span>
      </span>
      {!past ? <Button variant="ghost" size="icon" className="relative z-10 h-8 w-8 shrink-0 text-muted-foreground" aria-label={`Dismiss ${n.title}`} title="Dismiss" onClick={() => dismiss([n], true)}><X className="h-4 w-4" /></Button>
        : !n.ended && <Button variant="ghost" size="icon" className="relative z-10 h-8 w-8 shrink-0 text-muted-foreground" aria-label={`Show ${n.title} again`} title="Show again" onClick={() => dismiss([n], false)}><Undo2 className="h-4 w-4" /></Button>}
    </li>
  );
}

export const NoticesScreen = paged("notifications", NoticesPage, "Notifications");
