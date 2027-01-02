"use client";

import { createElement, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { BatteryLow, Check, CheckCheck, CircleArrowUp, CircleCheck, Clock, Droplets, ExternalLink, Flame, History, KeyRound, PlugZap, RefreshCw, Siren, Sparkles, TriangleAlert, Undo2, Workflow } from "lucide-react";
import { toast } from "sonner";
import { UpdateIcon, UpdateProgress } from "@/components/integrations/FirmwareBar";
import { askInChat } from "@/components/chat/ask";
import { useDateTime } from "@/components/DateTimeProvider";
import { kindIcon } from "@/components/integrations/DeviceCard";
import { failed } from "@/components/integrations/device-ui";
import { paged } from "@/components/paged";
import { PageTop, TopButton } from "@/components/ui/page-top";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import type { Area } from "@/lib/notifications/facts";
import { HISTORY_DAYS, rowsOf, type Notice } from "@/lib/notifications/rows";
import { updateWords } from "@/lib/integrations/firmware";
import type { FirmwareUpdate } from "@/lib/integrations/types";
import { useLive } from "@/lib/live-client";
import { readPage } from "@/lib/page-memory";
import { listBox, menuContent, menuItem, rowCard } from "@/lib/ui-conventions";
import { useWide } from "@/lib/use-narrow";
import { cn } from "@/lib/utils";

const NAMES: Record<Area, string> = { alert: "Alerts", problem: "Problems", update: "Updates" };
const TONES: Record<Area, string> = { alert: "bg-destructive/15 text-destructive", problem: "bg-warning/15 text-warning", update: "bg-brand/15 text-brand" };
const LATER = [{ label: "In an hour", minutes: 60 }, { label: "In 8 hours", minutes: 480 }, { label: "In a day", minutes: 1440 }, { label: "In a week", minutes: 10_080 }];
const SIZES = [15, 30, 60];
type View = "all" | Area | "later";

function iconOf(n: Notice): React.ElementType {
  if (n.kind === "danger") return /leak|water|flood/i.test(n.title) ? Droplets : /smoke|gas\b|carbon|monoxide/i.test(n.title) ? Flame : Siren;
  if (n.kind === "fault") return /^battery/i.test(n.body) ? BatteryLow : TriangleAlert;
  if (n.kind === "offline") return n.device ? kindIcon(n.device.kind) : PlugZap;
  return { integrations: PlugZap, flow: Workflow, sign_in: KeyRound, firmware: CircleArrowUp, tiberius: CircleArrowUp }[n.kind];
}
const Symbol = ({ n, className }: { n: Notice; className: string }) => createElement(iconOf(n), { className });
const titleOf = (row: Notice[]) => row.length > 1 ? `${row.length} devices have new firmware` : row[0].title;
const idOf = (integration: number, device: string) => `${integration}:${device}`;
const going = (n: Notice) => n.updating?.state === "installing" || n.updating?.state === "restarting";
// "4 hours": how long it is so
function lasting(from: string) {
  const m = Math.max(1, Math.round((Date.now() - Date.parse(from)) / 60_000)), [n, unit] = m < 60 ? [m, "minute"] : m < 2880 ? [Math.round(m / 60), "hour"] : [Math.round(m / 1440), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

const send = async (method: string, url: string, body?: object) => {
  const res = await fetch(url, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
  return { ok: !!res?.ok, json: await res?.json().catch(() => null) as { error?: string; result?: string; detail?: string } | null };
};
const NOTICES = "/api/management/notices";
async function change(row: Notice[], what: { read: boolean } | { later: number }, said?: string) {
  const { ok } = await send("PUT", NOTICES, { ids: row.map(n => n.id), ...what });
  await readPage("notifications");
  if (!ok) { failed("That didn't work. Try again"); return; }
  if (said) toast.success(said, { action: { label: "Undo", onClick: () => void change(row, "later" in what ? { later: 0 } : { read: false }) } });
}

// Notifications, like an inbox: the list, and beside it (on a phone in a sheet) what is known about the chosen one and what can
// be done. past: the History page, with what is over or read, for 30 days. asks: the Chat can be asked why
function NoticesPage({ now: listed, later, earlier, asks, past }: { now: Notice[]; later: Notice[]; earlier: Notice[]; asks: boolean; past?: boolean }) {
  const { formatRecent, formatTime, formatDate } = useDateTime(), wide = useWide();
  const [view, setView] = useState<View>("all"), [chosen, setChosen] = useState<number | null>(null), [sheet, setSheet] = useState(false);
  const [page, setPage] = useState({ at: 1, size: SIZES[0] }), [busy, setBusy] = useState(false);
  // How far an installation is, as it happens
  const [installs, setInstalls] = useState<Map<string, FirmwareUpdate | undefined>>(new Map());
  useLive("devices", m => setInstalls(was => {
    const news = m.devices.filter(d => listed.some(n => n.device?.id === d.id && n.of === m.integration.id));
    return news.length ? new Map([...was, ...news.map(d => [idOf(m.integration.id, d.id), d.updating] as const)]) : was;
  }));
  const now = listed.map(n => { const id = n.device && idOf(n.of, n.device.id); return id && installs.has(id) ? { ...n, updating: installs.get(id) } : n; });
  const rows = rowsOf(now), put = later.map(n => [n]);
  const views = [
    { view: "all" as View, label: "All", rows },
    ...(Object.keys(NAMES) as Area[]).map(a => ({ view: a as View, label: NAMES[a], rows: rows.filter(r => r[0].area === a) })),
    { view: "later" as View, label: "Later", rows: put },
  ].filter(v => v.view === "all" || v.rows.length);
  const pages = Math.max(1, Math.ceil(earlier.length / page.size)), at = Math.min(page.at, pages);
  const open = views.find(v => v.view === view) ?? views[0], shown = past ? earlier.slice((at - 1) * page.size, at * page.size).map(n => [n]) : open.rows;
  const picked = shown.find(r => r.some(n => n.id === chosen)), row = picked ?? shown[0];
  const when = (d: string) => formatRecent(d) === formatTime(d) ? formatTime(d) : formatDate(d);
  const go = (v: View) => { setView(v); setChosen(null); };

  return (
    <>
      {past ? <PageTop title="History" back="/notifications">Solved or read in the last {HISTORY_DAYS} days</PageTop> : (
        <PageTop title="Notifications" actions={<>
          {rows.length > 0 && <TopButton icon={CheckCheck} label="Mark all as read" loading={busy} onClick={async () => { setBusy(true); await change(now, { read: true }, "All marked as read"); setBusy(false); }} />}
          {earlier.length > 0 && <TopButton icon={History} label="History" href="/notifications/history" />}
        </>} />
      )}
      {!past && views.length > 1 && !(views.length === 2 && rows.length && !put.length) && (
        <div className="mb-3 flex flex-wrap gap-1 sm:gap-1.5">
          {views.map(v => <Button key={v.view} size="sm" variant={v.view === open.view ? "default" : "outline"} aria-pressed={v.view === open.view} onClick={() => go(v.view)} className="rounded-full max-md:px-2.5">{v.label}<span className={cn("ml-1 tabular-nums opacity-75 sm:ml-1.5", v.view === "all" && "max-sm:sr-only")}>{v.rows.length}</span></Button>)}
        </div>
      )}
      {!row ? past ? <EmptyState icon={History} title="Nothing yet" description="What is solved or marked as read shows here." /> : <EmptyState icon={CircleCheck} title="All is well" description="Alerts, problems and updates show here." /> : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(20rem,2fr)_3fr]">
          <div className="min-w-0">
            <ul className={listBox}>
              {shown.map(r => {
                const n = r[0], on = wide && r === row;
                return (
                  <li key={n.id} className={cn("relative flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-accent/40", on && "bg-brand/15 hover:bg-brand/15")}>
                    <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", past ? "bg-muted text-muted-foreground" : TONES[n.area])}><Symbol n={n} className="h-4.5 w-4.5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-3">
                        <button type="button" aria-current={on || undefined} onClick={() => { setChosen(n.id); if (!wide) setSheet(true); }} className="min-w-0 flex-1 text-left text-sm font-medium wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">{titleOf(r)}</button>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{when(n.since)}</span>
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground wrap-anywhere">{r.some(going) ? `Installing on ${r.filter(going).map(x => x.title).join(", ")}` : r.length > 1 ? r.map(x => x.title).join(", ") : n.updating ? updateWords(n.updating).title : n.body}</span>
                    </span>
                    {!past ? <Mark label="Mark as read" icon={Check} onClick={() => change(r, { read: true }, "Marked as read")} /> : unread(n) ? <Mark label="Mark as unread" icon={Undo2} onClick={() => change(r, { read: false })} /> : shown.some(x => unread(x[0])) && <span className="w-9 shrink-0" />}
                  </li>
                );
              })}
            </ul>
            {past && earlier.length > SIZES[0] && <Pagination sizes={SIZES} page={at} pages={pages} pageSize={page.size} onPage={n => setPage(x => ({ ...x, at: n }))} onPageSize={size => setPage({ at: 1, size })} />}
          </div>
          {wide ? <section aria-label={titleOf(row)} className={cn(rowCard, "sticky top-0 p-5")}><h2 className="sr-only">{titleOf(row)}</h2><Detail key={row[0].id} row={row} asks={asks} /></section>
            : <Dialog open={sheet && !!picked} onOpenChange={setSheet}><DialogContent>
                <DialogHeader className="sr-only"><DialogTitle>{titleOf(row)}</DialogTitle><DialogDescription>{row[0].body}</DialogDescription></DialogHeader>
                {picked && <Detail key={picked[0].id} row={picked} asks={asks} />}
              </DialogContent></Dialog>}
        </div>
      )}
    </>
  );
}

// Read, but still so: it can be put back. What is over can't
const unread = (n: Notice) => n.read && !n.ended;

// The button at the end of every row, above the row's own press
const Mark = ({ label, icon: Icon, onClick }: { label: string; icon: React.ElementType; onClick: () => void }) => (
  <Button variant="ghost" size="icon" title={label} aria-label={label} onClick={onClick} className="relative z-1 h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"><Icon className="h-4.5 w-4.5" /></Button>
);

// row: one, or all devices with new firmware
function Detail({ row, asks }: { row: Notice[]; asks: boolean }) {
  const { formatRecent } = useDateTime(), router = useRouter();
  const [busy, setBusy] = useState(false);
  const n = row[0], many = row.length > 1, away = /^https:/.test(n.href), past = !!n.ended || n.read, can = row.filter(x => x.update && (!x.updating || x.updating.state === "failed")), u = many ? undefined : n.updating;

  // Whether it still is so, asked now instead of within a minute
  async function look(over: string, still: string) {
    await send("POST", NOTICES);
    const left = await fetch("/api/pages/notifications", { cache: "no-store" }).then(r => r.json() as Promise<{ now: Notice[] }>).then(p => p.now.some(x => x.id === n.id)).catch(() => true);
    if (left) toast(still); else toast.success(over);
    await readPage("notifications");
  }
  async function doing(what: () => Promise<void>) { setBusy(true); await what(); setBusy(false); }
  const check = () => doing(async () => { await send("GET", `/api/management/integrations/${n.of}/devices`); await look(`${n.device?.name ?? n.about.find(a => a.label === "Integration")?.value ?? "It"} is back`, "Still the same"); });
  const again = () => doing(async () => {
    const { ok, json } = await send("POST", `/api/automations/flows/${n.of}/run`);
    if (!ok) { failed(json?.error ?? "The flow didn't start"); return; }
    if (json?.result === "running") { toast("It is running"); return; }
    await look("The flow ran without a problem", json?.detail ?? "It failed again");
  });
  const install = (list: Notice[]) => doing(async () => {
    for (const x of list) {
      const { ok, json } = await send("POST", `/api/management/integrations/${x.of}/action`, { deviceId: x.device!.id, deviceName: x.device!.name, key: x.update, label: "Update firmware" });
      if (!ok) failed(`${x.device!.name}: ${json?.error ?? "it didn't respond"}`);
    }
  });

  const main = past ? null
    : n.kind === "offline" || n.kind === "integrations" ? <Button onClick={check} loading={busy}><RefreshCw className="mr-1.5 h-4 w-4" />Check again</Button>
    : n.kind === "flow" ? <Button onClick={again} loading={busy}><RefreshCw className="mr-1.5 h-4 w-4" />Run again</Button>
    : can.length ? <Button onClick={() => install(can)} loading={busy}><CircleArrowUp className="mr-1.5 h-4 w-4" />{!many ? "Update" : can.length === row.length ? "Update all" : `Update ${can.length} device${can.length === 1 ? "" : "s"}`}</Button> : null;
  const label = n.kind === "sign_in" ? "Sign in" : n.kind === "tiberius" ? "How to update" : "Open";
  const link = <><ExternalLink className="mr-1.5 h-4 w-4" />{label}</>;
  const about = [{ label: n.ended || !n.days ? "From" : "Since", value: n.ended || !n.days ? formatRecent(n.since) : `${formatRecent(n.since)}, for ${lasting(n.since)}` }, ...n.ended ? [{ label: "Until", value: formatRecent(n.ended) }] : [], ...n.later ? [{ label: "Shows again", value: formatRecent(n.later) }] : [], ...n.about];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-center gap-3 max-lg:pr-10">
        <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl", past ? "bg-muted text-muted-foreground" : TONES[n.area])}><Symbol n={n} className="h-6 w-6" /></span>
        <span className="min-w-0"><span className="block text-lg font-semibold leading-snug wrap-anywhere">{titleOf(row)}</span>{!many && !u && <span className="block text-sm text-muted-foreground wrap-anywhere">{n.body}{n.note && n.kind === "firmware" && !past && <span className="block">{n.note}</span>}</span>}</span>
      </div>
      {u && <div role="status"><p className="flex items-center gap-2 text-sm font-medium"><UpdateIcon update={u} className="h-4.5 w-4.5 shrink-0" />{updateWords(u).title}</p><p className="mt-0.5 text-sm text-muted-foreground">{updateWords(u).text}</p><UpdateProgress update={u} className="mt-3" /></div>}
      <div className="grid grid-cols-2 gap-2 [&>:only-child]:col-span-2 max-sm:has-[>:nth-child(3):last-child]:[&>:first-child]:col-span-2 max-sm:*:px-2 sm:has-[>:nth-child(3):last-child]:grid-cols-3 2xl:has-[>:nth-child(4)]:grid-cols-4">
        {main}
        {!many && <Button asChild variant={main ? "outline" : "default"}>{away ? <a href={n.href} target="_blank" rel="noreferrer">{link}</a> : <Link href={n.href}>{link}</Link>}</Button>}
        {!past && (n.later ? <Button variant="outline" onClick={() => change(row, { later: 0 })}><Undo2 className="mr-1.5 h-4 w-4" />Show now</Button> : (
          <DropdownMenuPrimitive.Root modal={false}>
            <DropdownMenuPrimitive.Trigger asChild><Button variant="outline"><Clock className="mr-1.5 h-4 w-4" />Later</Button></DropdownMenuPrimitive.Trigger>
            <DropdownMenuPrimitive.Portal>
              <DropdownMenuPrimitive.Content align="start" sideOffset={4} collisionPadding={16} className={cn(menuContent, "min-w-36")}>
                {LATER.map(l => <DropdownMenuPrimitive.Item key={l.minutes} onSelect={() => void change(row, { later: l.minutes }, `Shows again ${l.label.toLowerCase()}`)} className={menuItem}>{l.label}</DropdownMenuPrimitive.Item>)}
              </DropdownMenuPrimitive.Content>
            </DropdownMenuPrimitive.Portal>
          </DropdownMenuPrimitive.Root>
        ))}
        {!past && <Button variant="outline" onClick={() => change(row, { read: true }, "Marked as read")}><Check className="mr-1.5 h-4 w-4" />Mark as read</Button>}
        {unread(n) && <Button variant="outline" onClick={() => change(row, { read: false })}><Undo2 className="mr-1.5 h-4 w-4" />Mark as unread</Button>}
      </div>
      {many ? (
        <ul className="divide-y border-t">
          {row.map(x => (
            <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <span className="min-w-0 flex-1"><Link href={x.href} className="text-sm font-medium wrap-anywhere hover:underline">{x.title}</Link><span className="block text-xs text-muted-foreground wrap-anywhere">{[x.about.find(a => a.label === "Area")?.value, x.updating ? updateWords(x.updating).title : x.body].filter(Boolean).join(" · ")}{x.note && !x.updating && <span className="block">{x.note}</span>}</span></span>
              {x.updating && x.updating.state !== "failed" ? <UpdateIcon update={x.updating} className="h-5 w-5 shrink-0" /> : x.update ? <Button size="sm" variant="outline" disabled={busy} onClick={() => install([x])}>Update</Button> : <Button asChild size="sm" variant="outline"><Link href={x.href}>Open</Link></Button>}
              {x.updating && <UpdateProgress update={x.updating} className="basis-full" />}
            </li>
          ))}
        </ul>
      ) : (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:has-[>:nth-child(4):last-child]:grid-cols-2">
          {about.map(a => <div key={a.label} className="min-w-0 rounded-xl border border-edge px-3 py-2"><dt className="text-xs text-muted-foreground">{a.label}</dt><dd className="text-sm font-medium wrap-anywhere">{a.value}</dd></div>)}
        </dl>
      )}
      {row.some(going) && <p className="text-sm text-muted-foreground">You can leave this page. It goes on by itself, and leaves this list a while after it is done.</p>}
      {n.days && <Days days={n.days} times={n.times ?? 1} offline={n.kind === "offline"} />}
      {asks && !past && n.area !== "update" && (
        <div className="flex items-center gap-3 border-t pt-4">
          <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", TONES.update)}><Sparkles className="h-4.5 w-4.5" /></span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-medium">Find out why</span><span className="block text-xs text-muted-foreground">The Chat looks into it, and at what happened before</span></span>
          <Button variant="outline" onClick={() => { askInChat(`Find out why, and what I can do about it: ${n.title}. ${n.body}`); router.push("/chat"); }}>Ask</Button>
        </div>
      )}
    </div>
  );
}

// On which of the last 30 days it was so
function Days({ days, times, offline }: { days: (boolean | null)[]; times: number; offline: boolean }) {
  const said = `${offline ? "Offline" : "It happened"} ${times === 1 ? "once" : `${times} times`}`, kept = days.filter(d => d !== null).length;
  return (
    <div>
      <p className="mb-1.5 flex justify-between gap-3 text-sm"><span className="font-medium">Last {kept < HISTORY_DAYS ? `${kept} day${kept === 1 ? "" : "s"}` : `${HISTORY_DAYS} days`}</span><span className="text-muted-foreground">{said}</span></p>
      <div role="img" aria-label={said} className="flex h-9 gap-0.5 sm:gap-1">
        {days.map((d, n) => <span key={n} className={cn("min-w-0 flex-1 rounded-sm sm:rounded-md", d === null ? "bg-muted" : d ? "bg-warning" : "bg-success/40")} />)}
      </div>
    </div>
  );
}

export const NoticesScreen = paged("notifications", NoticesPage, "Notifications");
export const PastNoticesScreen = paged<"notifications", { past: true }>("notifications", NoticesPage, "History");
