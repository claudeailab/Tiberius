"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BellRing, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useDateTime } from "@/components/DateTimeProvider";
import { Button } from "@/components/ui/button";
import { SettingRow } from "@/components/ui/setting-row";
import { Switch } from "@/components/ui/switch";
import { save } from "@/lib/instant-save";
import { KINDS, type NotifyPrefs } from "@/lib/notifications/kinds";
import { tellApp, useAppNotifications, useAppNotifies, type AppNotifications } from "@/lib/iphone-app";
import type { Iphone } from "@/lib/notifications/iphones";
import { groupColumns, groupTitle, rowCard, rowList } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

const API = "/api/configuration/notifications";

function Card({ title, icon: Icon, children }: { title: string; icon: React.ElementType; children: React.ReactNode }) {
  return (
    <section aria-label={title} data-plain="md" className={rowCard}>
      <div className={groupTitle}><Icon aria-hidden className="h-4 w-4 shrink-0 text-brand" /><h2 className="min-w-0 flex-1">{title}</h2></div>
      <div className={cn(rowList, "px-3 md:px-0")}>{children}</div>
    </section>
  );
}

// Settings → Notifications in the iPhone app: this iPhone (turned on here, with a test), the user's others, and what
// Tiberius tells without a flow. Every change is saved at once
export function NotificationSettings({ devices, initial }: { devices: Iphone[]; initial: NotifyPrefs }) {
  const router = useRouter();
  const { formatDate } = useDateTime();
  const [prefs, setPrefs] = useState(initial);
  const saved = useRef(initial), last = useRef<Promise<unknown>>(Promise.resolve());

  // One after the other, so the last choice is the one that stays
  function change(next: NotifyPrefs) {
    setPrefs(next);
    last.current = last.current.then(async () => {
      if (await save(API, next, "PUT")) saved.current = next;
      else setPrefs(now => now === next ? saved.current : now);
    });
  }

  return (
    <div className={cn(groupColumns, "lg:columns-2")}>
      <Devices devices={devices} refresh={() => router.refresh()} formatDate={formatDate} />
      <Card title="Tell me when" icon={BellRing}>
        {KINDS.map(k => (
          <SettingRow key={k.value} inline label={k.label} description={k.description}>
            <Switch aria-label={k.label} checked={prefs[k.value]} onCheckedChange={on => change({ ...prefs, [k.value]: on })} />
          </SettingRow>
        ))}
        <p className="py-3 text-sm text-muted-foreground">For anything else, add <span className="text-foreground">Send a notification</span> to a <Link href="/flows" className="text-brand underline-offset-4 hover:underline">flow</Link>.</p>
      </Card>
    </div>
  );
}

const HERE: Record<AppNotifications["state"], string> = {
  on: "Get notifications here", off: "Get notifications here",
  denied: "Not allowed yet: switch it on to open the iPhone's settings",
  unavailable: "This copy of the app can't get notifications. The one from TestFlight or the App Store can.",
};

// This iPhone's switch, then the user's other iPhones
function Devices({ devices, refresh, formatDate }: { devices: Iphone[]; refresh: () => void; formatDate: (d: string) => string }) {
  const app = useAppNotifications(), notifies = useAppNotifies();
  const [working, setWorking] = useState(false), [testing, setTesting] = useState(false);
  const [reading, read] = useTransition();
  const [wanted, setWanted] = useState<boolean | null>(null);   // this iPhone's switch, until the server has it
  // The app has just been allowed notifications, and has added this iPhone
  useEffect(() => { if (app?.id && !devices.some(d => d.hash === app.id)) read(refresh); }, [app]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Which iPhone this is, only the app knows; whether it gets notifications, only the server
  const mine = devices.find(d => d.hash === app?.id), busy = working || reading;

  async function run(work: () => Promise<unknown>) {
    setWorking(true);
    await work();
    setWorking(false);
    read(() => { refresh(); setWanted(null); });
  }
  const turn = (device: Iphone, enabled: boolean) => run(() => save(`${API}/devices`, { id: device.id, enabled }, "PATCH"));
  function allow(on: boolean) {
    if (!mine) return tellApp("notifications");   // the app asks, or opens the iPhone's settings
    setWanted(on);
    turn(mine, on);
  }
  async function test(id: number) {
    setTesting(true);
    const r = await fetch(`${API}/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).catch(() => null);
    if (r?.ok) toast.success("Test sent to this iPhone");
    else toast.error((await r?.json().catch(() => null))?.error ?? "Couldn't send the test notification", { duration: 15000, closeButton: true });
    setTesting(false);
  }

  return (
    <Card title="Your iPhones" icon={Bell}>
      <SettingRow inline label="This iPhone" description={notifies ? HERE[app?.state ?? "off"] : "Update the app to get notifications here"}>
        <Switch aria-label="Notifications on this iPhone" checked={wanted ?? !!mine?.enabled} disabled={busy || !notifies || app?.state === "unavailable"} onCheckedChange={allow} />
      </SettingRow>
      {mine?.enabled && !busy && (
        <SettingRow inline label="Test" description="See if a notification reaches this iPhone">
          <Button size="sm" variant="outline" onClick={() => test(mine.id)} loading={testing}>Send Test</Button>
        </SettingRow>
      )}
      {devices.filter(d => d !== mine).map(d => (
        <SettingRow key={d.id} inline label={<><Smartphone aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />{d.label}</>} description={d.createdAt ? `Added ${formatDate(d.createdAt)}` : undefined}>
          <span className="flex shrink-0 items-center gap-2">
            <Button size="icon" variant="ghost" aria-label={`Remove ${d.label}`} title="Remove" disabled={busy} onClick={() => run(() => save(`${API}/devices`, { id: d.id }, "DELETE"))}><Trash2 className="h-4 w-4" /></Button>
            <Switch aria-label={`Notifications on ${d.label}`} checked={d.enabled} disabled={busy} onCheckedChange={enabled => turn(d, enabled)} />
          </span>
        </SettingRow>
      ))}
    </Card>
  );
}
