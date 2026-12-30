"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, LogIn, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { useDateTime } from "@/components/DateTimeProvider";
import { BackFrom, COMPACT, IntegrationActions } from "@/components/integrations/IntegrationActions";
import { StatusPill } from "@/components/integrations/StatusPill";
import { failed } from "@/components/integrations/device-ui";
import { copyText } from "@/lib/copy";
import { cn } from "@/lib/utils";
import { pageTitle } from "@/lib/ui-conventions";
import { AI_MAKERS, EFFORTS, PATIENCES, patienceName, providerInfo, type AiProvider, type IntegrationDevices, type IntegrationSummary } from "@/lib/integrations/types";

const CHATGPT_SECURITY = "https://chatgpt.com/#settings/Security";
const link = "inline-flex items-center gap-1 font-medium text-brand hover:underline";

// An AI integration (Claude, ChatGPT, DeepSeek): the header line of every integration, over one card with the sign-in or, once
// signed in, the model, its effort and who pays. It opens as of the last check (initial) while a new one runs, which takes
// seconds. Claude gives a code to paste here; ChatGPT takes a code shown here;
// DeepSeek has a key, which its form asks for
export function AiDetail({ initial, alone }: { initial: IntegrationDevices; alone: boolean }) {
  const edit = useMay()("integrations:edit");
  const { formatRecent, formatDate, formatDateTime } = useDateTime();
  const router = useRouter();
  const [group, setGroup] = useState(initial);
  const [checked, setChecked] = useState(false);   // since the page opened
  const changes = useRef(0);                       // choices made here: a check that began before one doesn't undo it
  const [checking, setChecking] = useState(false);
  const [again, setAgain] = useState(false);       // Sign In Again was pressed
  const [opened, setOpened] = useState<"sign-in" | "backup" | null>(null);   // Claude: its page was opened for this, the code it shows is asked for
  const [answer, setAnswer] = useState("");
  const [device, setDevice] = useState<{ url: string; code: string } | null>(null);   // ChatGPT: its page and the code to enter there
  const [busy, setBusy] = useState(false);

  const i = group.integration, id = initial.integration.id;
  const openai = i.provider === "openai", keyed = i.provider === "deepseek", maker = AI_MAKERS[i.provider as AiProvider];
  const models = group.models;

  const load = async () => {
    const before = changes.current;
    const g = await fetch(`/api/management/integrations/${id}/devices`, { cache: "no-store" }).then(r => r.ok ? r.json() as Promise<IntegrationDevices> : null).catch(() => null);
    if (g) setGroup(now => before === changes.current ? g : { ...g, integration: { ...g.integration, name: now.integration.name, model: now.integration.model, effort: now.integration.effort } });
    setChecked(true);
    return !!g;
  };
  const onOpen = useEffectEvent(load);
  useEffect(() => { onOpen(); }, []);

  async function check() {
    setChecking(true);
    const ok = await load();
    setChecking(false);
    if (!ok) failed("Couldn't check the connection");
  }

  function signedIn(g: IntegrationDevices) {
    const backup = opened === "backup";
    setGroup(g);
    setAnswer("");
    setOpened(null);
    setDevice(null);
    setAgain(false);
    router.refresh();   // the microphone button needs an AI
    toast.success(backup ? "Backup token added" : `Signed in to ${maker.name}`);
  }

  async function removeBackup() {
    if (!confirm(`Remove the backup token? ${i.backup?.used ? "Claude stops until you sign in again. " : ""}Tiberius forgets it; at Claude it runs out on ${formatDate(i.backup!.ends)}.`)) return;
    setBusy(true);
    const res = await fetch(`/api/management/anthropic/backup?id=${i.id}`, { method: "DELETE" }).catch(() => null);
    const json = await res?.json().catch(() => null) as IntegrationDevices & { error?: string } | null;
    setBusy(false);
    if (!res?.ok || !json) failed(json?.error ?? "Couldn't remove it"); else setGroup(json);
  }

  async function finish() {
    setBusy(true);
    const res = await fetch("/api/management/anthropic/finish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: i.id, code: answer.trim(), backup: opened === "backup" }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as IntegrationDevices & { error?: string } | null;
    setBusy(false);
    if (!res?.ok || !json) failed(json?.error ?? "The sign-in didn't complete"); else signedIn(json);
  }

  const signInUrl = `/api/management/openai/sign-in?id=${i.id}`;
  async function getCode() {
    setBusy(true);
    const res = await fetch(signInUrl, { method: "POST" }).catch(() => null);
    const json = await res?.json().catch(() => null) as { url: string; code: string; error?: string } | null;
    setBusy(false);
    if (!res?.ok || !json) failed(json?.error ?? "The sign-in didn't start"); else setDevice(json);
  }

  // Until the code was entered at OpenAI: then this page goes on by itself
  const onSignedIn = useEffectEvent(signedIn);
  useEffect(() => {
    if (!device) return;
    let live = true, timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const now = await fetch(signInUrl, { cache: "no-store" }).then(r => r.json() as Promise<{ state: string; error?: string }>).catch(() => null);
      if (!live) return;
      if (now?.state === "done") {
        const g = await fetch(`/api/management/integrations/${id}/devices`, { cache: "no-store" }).then(r => r.ok ? r.json() as Promise<IntegrationDevices> : null).catch(() => null);
        if (!live) return;
        if (g) onSignedIn(g); else timer = setTimeout(ask, 2000);
      } else if (now?.state === "failed") { setDevice(null); failed(now.error ?? "The sign-in didn't complete"); }
      else timer = setTimeout(ask, 2000);
    };
    timer = setTimeout(ask, 2000);
    return () => { live = false; clearTimeout(timer); };
  }, [device, signInUrl, id]);

  async function choose(change: { model?: string; effort?: string }) {
    const before = group.integration;
    changes.current++;
    setGroup(g => ({ ...g, integration: { ...g.integration, ...change } }));
    const res = await fetch(`/api/management/integrations/${i.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }).catch(() => null);
    const json = await res?.json().catch(() => null) as { integration?: IntegrationSummary; error?: string } | null;
    if (!res?.ok || !json?.integration) { setGroup(g => ({ ...g, integration: { ...g.integration, model: before.model, effort: before.effort } })); failed(json?.error ?? "Couldn't save"); return; }
    setGroup(g => ({ ...g, integration: json.integration! }));
  }

  // ChatGPT's own voice in the conversations, and how long they listen
  async function talk(change: { talks: boolean } | { patience: number }) {
    const before = group.talks;
    changes.current++;
    setGroup(g => ({ ...g, talks: g.talks && ("talks" in change ? { ...g.talks, on: change.talks } : { ...g.talks, ...change }) }));
    const res = await fetch(`/api/management/integrations/${i.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }).catch(() => null);
    if (res?.ok) router.refresh(); else { setGroup(g => ({ ...g, talks: before })); failed((await res?.json().catch(() => null))?.error ?? "Couldn't save"); }
  }

  const meta = [providerInfo(i.provider)?.methods[0].label, i.account, i.checkedAt && `checked ${formatRecent(i.checkedAt)}`].filter(Boolean).join(" · ");
  const usage = group.usage, plan = usage?.plan ? ` ${usage.plan}` : "", extra = `${usage?.workspace ? ` · ${usage.workspace}` : ""}${usage?.credits ? ` · credits: ${usage.credits}` : ""}`;
  const signing = edit && !keyed && (!i.signedIn || again);
  const model = models?.find(m => m.value === i.model), efforts = model?.efforts, eyes = model?.blind && models?.find(m => !m.blind);

  const codeForm = (
    <form onSubmit={e => { e.preventDefault(); if (answer.trim()) finish(); }} className="flex flex-col gap-1.5">
      <label htmlFor="answer" className="text-sm font-medium">Paste the code Claude shows</label>
      <div className="flex gap-2">
        <Input id="answer" value={answer} onChange={e => setAnswer(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} className="min-w-0 flex-1" />
        <Button type="submit" disabled={!answer.trim()} loading={busy} className="shrink-0">Finish</Button>
      </div>
      <p className="text-xs text-muted-foreground">The page asks for Claude Code: that is what Tiberius uses. The first time it can take up to a minute to open.</p>
    </form>
  );

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <BackFrom integration={i} alone={alone} />
        <h1 className={cn(pageTitle, "min-w-0 wrap-break-word")}>{i.name}</h1>
        <span className="text-sm text-muted-foreground max-xl:order-last max-xl:w-full"><span className="mr-1.5"><StatusPill status={i.status} /></span>{meta}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {i.signedIn && (
            <>
              <Button variant="outline" onClick={check} loading={checking} aria-label="Check" title="Check" className={COMPACT.button}><RefreshCw className={COMPACT.icon} /><span className={COMPACT.text}>Check</span></Button>
              {edit && !keyed && <Button variant="outline" onClick={() => { setAgain(a => !a); setOpened(null); setAnswer(""); }} aria-label="Sign In Again" aria-pressed={again} title="Sign In Again" className={cn(COMPACT.button, again && "bg-accent")}><LogIn className={COMPACT.icon} /><span className={COMPACT.text}>Sign In Again</span></Button>}
            </>
          )}
          <IntegrationActions integration={i} alone={alone} onSaved={g => { changes.current++; setGroup(g); }} />
        </div>
      </div>
      {i.status === "error" && i.statusMessage && <p className="mb-3 text-sm text-destructive">{i.statusMessage}</p>}
      {group.twin && !signing && <p className="mb-3 text-sm text-warning">{group.twin} uses the same account. For another one, sign out at {openai ? "chatgpt.com" : "claude.ai"}, then press Sign In Again.</p>}
      {i.backup?.used && !again && <p className="mb-3 text-sm text-warning">Claude runs on its backup token, which can&apos;t show how much of your plan is used: press Sign In Again.</p>}

      <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="ui-card flex min-w-0 flex-col gap-3 rounded-xl border border-edge bg-card p-4 shadow-xs">
        {signing ? (
          <>
            <p className="text-sm text-muted-foreground">
              {openai ? "Tiberius uses the usage included in your ChatGPT plan, through Codex. No key and no extra bill."
                : "Tiberius uses the usage included in your Claude plan (Pro, Max, Team or Enterprise), through Claude Code. No key and no extra bill."}
            </p>
            {openai ? device ? (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="rounded-lg bg-muted px-3 py-1.5 font-mono text-xl font-semibold tracking-wider">{device.code}</span>
                  <a href={device.url} target="_blank" rel="noopener noreferrer" className={buttonVariants()} onClick={() => { copyText(device.code); }}><Copy className="mr-1.5 h-4 w-4" />Copy and open ChatGPT</a>
                </div>
                <p className="flex items-center gap-2 text-sm"><Spinner className="h-4 w-4" />Enter the code there. This page goes on by itself.</p>
                <p className="text-xs text-muted-foreground">If ChatGPT says codes are turned off, allow device code login once in <a href={CHATGPT_SECURITY} target="_blank" rel="noopener noreferrer" className={link}>ChatGPT → Settings → Security</a>.</p>
              </>
            ) : <div><Button onClick={getCode} loading={busy}>Sign in with ChatGPT</Button></div>
              : <div><a href={`/api/management/anthropic/start?id=${i.id}`} target="_blank" rel="noopener" onClick={() => setOpened("sign-in")} className={buttonVariants()}>Sign in with Claude</a></div>}
            {opened === "sign-in" && codeForm}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm font-medium">Model{eyes && <span className="block text-xs font-normal text-muted-foreground">Can&apos;t see pictures: {eyes.label} answers when there is one.</span>}</span>
              {models ? (
                <Select disabled={!edit} value={i.model} onValueChange={model => choose({ model })}>
                  <SelectTrigger className="w-auto min-w-0" aria-label="Model"><SelectValue /></SelectTrigger>
                  <SelectContent>{models.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                </Select>
              ) : checked ? <span className="text-sm text-muted-foreground">{i.model ?? "Not known"}</span> : <Skeleton className="h-9 w-40" />}
            </div>
            {!!efforts?.length && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-sm font-medium">Effort<span className="block text-xs font-normal text-muted-foreground">More effort thinks longer and {keyed ? "costs more" : "uses more of your plan"}.</span></span>
                <Select disabled={!edit} value={i.effort || "default"} onValueChange={e => choose({ effort: e === "default" ? "" : e })}>
                  <SelectTrigger className="w-auto shrink-0" aria-label="Effort"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default</SelectItem>
                    {efforts.map(e => <SelectItem key={e} value={e}>{EFFORTS[e]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            {group.talks && (
              <label className="flex items-center justify-between gap-4">
                <span className="text-sm font-medium">Conversations<span className="block text-xs font-normal text-muted-foreground">With ChatGPT&apos;s own voice, in every chat. Uses your plan: about $0.05 of it a minute.</span></span>
                <Switch checked={group.talks.on} onCheckedChange={talks => talk({ talks })} disabled={!edit} aria-label="Conversations" />
              </label>
            )}
            {group.talks?.on && group.talks.patience !== null && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-sm font-medium">Listens for<span className="block text-xs font-normal text-muted-foreground">A conversation ends when nobody speaks for this long.</span></span>
                <Select disabled={!edit} value={`${group.talks.patience}`} onValueChange={p => talk({ patience: Number(p) })}>
                  <SelectTrigger className="w-auto shrink-0" aria-label="Listens for"><SelectValue /></SelectTrigger>
                  <SelectContent>{PATIENCES.map(p => <SelectItem key={p} value={`${p}`}>{patienceName(p)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {!!usage?.limits.length && (
              <ul className="flex flex-col gap-2.5">
                {usage.limits.map(l => (
                  <li key={l.label} className="text-sm">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="font-medium">{l.label}</span><span className="text-muted-foreground tabular-nums">{Math.round(l.used)}% used{l.resets && ` · starts again ${formatDateTime(l.resets)}`}</span></p>
                    <div role="meter" aria-label={`${l.label} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(l.used)} className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", l.used >= 90 ? "bg-destructive" : "bg-brand")} style={{ width: `${Math.min(100, Math.max(0, l.used))}%` }} /></div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span>{keyed ? `Paid by use${usage?.credits ? ` · balance ${usage.credits}` : ""}` : openai ? `Using your ChatGPT${plan} plan${extra}` : `Using your Claude${plan} plan${extra}${i.signInEnds ? ` · signed in until ${formatDate(i.signInEnds)}` : ""}`}</span>
              <a href={maker.usage} target="_blank" rel="noopener noreferrer" className={link}>Manage usage <ExternalLink className="h-3 w-3" /></a>
            </div>
            {i.provider === "anthropic" && (edit || i.backup) && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-sm font-medium">Backup token<span className="block text-xs font-normal text-muted-foreground">
                  {i.backup ? `${i.backup.used ? "In use" : "Takes over when the sign-in ends"} · good until ${formatDate(i.backup.ends)}` : "Good for a year. Keeps Claude working when the sign-in ends."}
                </span></span>
                {!edit ? null : i.backup ? <Button variant="outline" size="sm" onClick={removeBackup} loading={busy} className="shrink-0">Remove</Button>
                  : <a href={`/api/management/anthropic/start?id=${i.id}&for=backup`} target="_blank" rel="noopener" onClick={() => setOpened("backup")} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}>Add</a>}
              </div>
            )}
            {opened === "backup" && codeForm}
          </>
        )}
      </div>
      </div>
    </>
  );
}
