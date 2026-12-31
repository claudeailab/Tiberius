"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { InstructionTopic, Told, ToldTool } from "@/lib/ai-chat/instruction-types";
import { copyText } from "@/lib/copy";
import { cn } from "@/lib/utils";

const DATA = " params: {", TOOLS = "Tools";
const words = (parts: Told[]) => parts.reduce((n, p) => n + p.text.split(/\s+/).length, 0);

// A flow card's settings are told as data: folded, so that the words around them can be read
function Line({ text }: { text: string }) {
  const at = text.indexOf(DATA);
  if (at < 0) return text;
  return <>{text.slice(0, at)}<details className="text-muted-foreground"><summary className="w-fit cursor-pointer rounded outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40">Its settings, as data</summary><span className="font-mono text-xs">{text.slice(at + 1)}</span></details></>;
}

// Word for word; only the dashes of its lists become a list, and a line that ends with a colon stands out
function Lines({ text }: { text: string }) {
  return text.split("\n").map((line, n) => {
    const [, inner, item] = /^( *)- (.*)$/.exec(line) ?? [];
    if (item !== undefined) return <div key={n} className={cn("relative break-inside-avoid pl-4 wrap-anywhere before:absolute before:left-0 before:text-muted-foreground before:content-['–']", inner && "ml-4")}><Line text={item} /></div>;
    return line.trim() ? <p key={n} className={cn("col-span-full wrap-anywhere", /^[^.]{1,60}:$/.test(line) && "break-after-avoid font-semibold")}>{line}</p> : null;
  });
}

// As many columns as the words fill and the page has room for. What can be unfolded stands in rows instead: opening one
// then moves only what is below it, never to another column
const ROWS = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] items-start gap-x-9 gap-y-3";
function Parts({ title, parts }: { title: string; parts: Told[] }) {
  const shown = parts.map(p => ({ ...p, text: p.text.startsWith(`${title}:\n`) ? p.text.slice(title.length + 2) : p.text }));
  const inside = shown.map((p, n) => <Part key={n} title={p.title}><Lines text={p.text} /></Part>);
  return shown.some(p => p.text.includes(DATA)) ? <div className={cn("text-sm leading-relaxed", ROWS)}>{inside}</div>
    : <div style={{ columns: `${Math.ceil(words(parts) / 45)} 18rem` }} className="gap-9 text-sm leading-relaxed [column-rule:1px_solid_var(--color-border)] *:mb-2">{inside}</div>;
}
const Part = ({ title, children }: { title?: string; children: React.ReactNode }) => <>{title && <h3 className="break-after-avoid font-semibold text-brand not-first:mt-4">{title}</h3>}{children}</>;

function Tools({ of }: { of: InstructionTopic["tools"] }) {
  return of.map((g, n) => (
    <section key={n} aria-label={g.title ?? TOOLS} className="flex flex-col gap-3">
      {g.title && <h3 className="text-sm font-semibold text-brand">{g.title}</h3>}
      <div className={ROWS}>
        {g.tools.map(t => (
          <div key={t.name} className="min-w-0 text-sm leading-relaxed">
            <p className="wrap-anywhere"><span className="font-mono font-semibold">{t.name}</span> {t.text}</p>
            {t.fields.map((f, i) => <p key={i} className="pl-4 text-muted-foreground wrap-anywhere">{f}</p>)}
          </div>
        ))}
      </div>
    </section>
  ));
}

const plainTool = (x: ToldTool) => [`${x.name}: ${x.text}`, ...x.fields.map(f => `  ${f}`)].join("\n");
const plain = (t: InstructionTopic) => [...t.sections.flatMap(s => s.parts.map(p => (p.title ? `# ${p.title}\n` : "") + p.text)), ...t.tools.map(g => `# ${g.title ? `${g.title}: tools` : TOOLS}\n${g.tools.map(plainTool).join("\n")}`)].join("\n\n");

const Note = ({ label, children }: { label: string; children: React.ReactNode }) => <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground"><span className="font-semibold text-foreground">{label}</span> {children}</p>;

// Configuration → AI Instructions: what each AI is told. A tab for each topic (on a phone a list), and inside it one for each of
// its sections; both are in the address, so a reload and Back keep them
export function AiInstructions({ topics }: { topics: InstructionTopic[] }) {
  const query = useSearchParams();
  const [id, setId] = useState(query.get("tab")), topic = topics.find(t => t.id === id) ?? topics[0];
  const [part, setPart] = useState(query.get("part"));
  const names = [...topic.sections.map(s => s.title), ...(topic.tools.length ? [TOOLS] : [])], open = names.find(n => n === part) ?? names[0];
  const section = topic.sections.find(s => s.title === open);
  function show(tab: string, name?: string) {
    setId(tab);
    setPart(name ?? null);
    window.history.replaceState(null, "", `?${new URLSearchParams({ tab, ...(name && { part: name }) })}`);
  }
  return (
    <div className="flex flex-col gap-4 md:p-5">
      <nav aria-label="Instructions for" className="flex flex-wrap gap-1 max-md:hidden">
        {topics.map(t => <Button key={t.id} size="sm" variant={t === topic ? "default" : "ghost"} aria-current={t === topic ? "true" : undefined} onClick={() => show(t.id)} className="rounded-full">{t.title}</Button>)}
      </nav>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 md:hidden">
          <Select value={topic.id} onValueChange={v => show(v)}>
            <SelectTrigger aria-label="Instructions for"><SelectValue /></SelectTrigger>
            <SelectContent>{topics.map(t => <SelectItem key={t.id} value={t.id}>{t.title}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {names.length > 1 && <div className="min-w-0 max-md:order-last max-md:w-full"><Segmented wrap value={open} onChange={v => show(topic.id, v)} options={names.map(n => ({ value: n, label: n === TOOLS ? <>{n} <span className="tabular-nums opacity-75">{topic.tools.reduce((a, g) => a + g.tools.length, 0)}</span></> : n }))} /></div>}
        <p className="min-w-0 text-sm text-muted-foreground max-md:order-last max-md:w-full">{topic.where}</p>
        <Button variant="outline" size="sm" onClick={() => copyText(plain(topic))} aria-label={`Copy everything under ${topic.title}`} title={`Copy everything under ${topic.title}`} className="ml-auto shrink-0"><Copy className="mr-1.5 h-4 w-4" />Copy</Button>
      </div>
      {section?.along && <div className="grid gap-3 lg:auto-cols-fr lg:grid-flow-col">
        {open === names[0] && <Note label="Word for word:">what Tiberius tells the AI. It is built in and can&apos;t be changed here. &ldquo;…&rdquo; stands for the names in your home. The AI&apos;s maker adds instructions of its own, which Tiberius can&apos;t see.</Note>}
        <Note label="What goes with it:">{section.along}</Note>
      </div>}
      {section ? <Parts key={`${topic.id} ${open}`} title={open} parts={section.parts} /> : <Tools of={topic.tools} />}
    </div>
  );
}
