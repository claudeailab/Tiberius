"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { InstructionTopic } from "@/lib/ai-chat/instruction-types";
import { copyText } from "@/lib/copy";
import { cn } from "@/lib/utils";

// A flow card's settings are told as data: folded, so that the words around them can be read
function Line({ text }: { text: string }) {
  const at = text.indexOf(" params: {");
  if (at < 0) return text;
  return <>{text.slice(0, at)}<details className="text-muted-foreground"><summary className="w-fit cursor-pointer rounded outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40">Its settings, as data</summary><span className="font-mono text-xs">{text.slice(at + 1)}</span></details></>;
}

// Word for word; only the dashes of its lists become a list, and a line that ends with a colon stands out
function Told({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-1.5 text-sm leading-relaxed">
      {text.split("\n").map((line, n) => {
        const [, inner, item] = /^( *)- (.*)$/.exec(line) ?? [];
        if (item !== undefined) return <div key={n} className={cn("relative pl-4 wrap-anywhere before:absolute before:left-0 before:text-muted-foreground before:content-['–']", inner && "ml-4")}><Line text={item} /></div>;
        return line.trim() ? <p key={n} className={cn("wrap-anywhere", n > 0 && "mt-1.5", /^[^.]{1,60}:$/.test(line) && "font-semibold")}>{line}</p> : null;
      })}
    </div>
  );
}

const plain = (t: InstructionTopic) => [...t.parts.map(p => (p.title ? `# ${p.title}\n` : "") + p.text), ...(t.tools.length ? [`# Tools\n${t.tools.map(x => [`${x.name}: ${x.text}`, ...x.fields.map(f => `  ${f}`)].join("\n")).join("\n")}`] : [])].join("\n\n");

// Settings → AI Instructions: what each AI is told, one at a time. A phone chooses it from a list at the top
export function AiInstructions({ topics }: { topics: InstructionTopic[] }) {
  const [id, setId] = useState(topics[0].id), topic = topics.find(t => t.id === id) ?? topics[0];
  return (
    <div className="flex flex-col gap-4 md:p-5">
      <p className="text-sm text-muted-foreground">What Tiberius tells the AI, word for word. It is built in and can&apos;t be changed here. &ldquo;…&rdquo; stands for the names in your home. The AI&apos;s maker adds instructions of its own, which Tiberius can&apos;t see.</p>
      <div className="md:hidden">
        <Select value={topic.id} onValueChange={setId}>
          <SelectTrigger className="w-full" aria-label="Instructions for"><SelectValue /></SelectTrigger>
          <SelectContent>{topics.map(t => <SelectItem key={t.id} value={t.id}>{t.title}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid items-start gap-6 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
        <nav aria-label="Instructions for" className="sticky top-4 flex flex-col gap-0.5 max-md:hidden">
          {topics.map(t => (
            <button key={t.id} type="button" onClick={() => setId(t.id)} aria-current={t === topic ? "true" : undefined} className={cn("rounded-lg px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/40", t === topic && "bg-accent font-semibold text-brand")}>{t.title}</button>
          ))}
        </nav>
        <section aria-label={topic.title} className="flex min-w-0 flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold max-md:hidden">{topic.title}</h2>
              <p className="text-sm text-muted-foreground">{topic.where}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => copyText(plain(topic))} className="shrink-0"><Copy className="mr-1.5 h-4 w-4" />Copy</Button>
          </div>
          <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground"><span className="font-semibold text-foreground">What goes with it:</span> {topic.along}</p>
          <div className={cn("grid items-start gap-6", topic.tools.length > 0 && "xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]")}>
            <div className="flex min-w-0 flex-col gap-5">
              {topic.parts.map((p, n) => (
                <div key={n} className="flex flex-col gap-2">
                  {p.title && <h3 className="text-sm font-semibold text-brand">{p.title}</h3>}
                  <Told text={p.text} />
                </div>
              ))}
            </div>
            {topic.tools.length > 0 && <div className="flex min-w-0 flex-col gap-3">
              <h3 className="text-sm font-semibold text-brand">Its tools, and what it is told about them</h3>
              {topic.tools.map(t => (
                <div key={t.name} className="text-sm">
                  <p className="wrap-anywhere"><span className="font-mono font-semibold">{t.name}</span> {t.text}</p>
                  {t.fields.map((f, n) => <p key={n} className="pl-4 text-muted-foreground wrap-anywhere">{f}</p>)}
                </div>
              ))}
            </div>}
          </div>
        </section>
      </div>
    </div>
  );
}
