"use client";

import { useEffect } from "react";
import Link from "next/link";
import { BatteryWarning, CloudDownload, MessagesSquare, ShieldAlert, Sparkles, Workflow } from "lucide-react";
import { useMay } from "@/components/AccessProvider";
import { AiChat, useAiChat } from "@/components/ai/AiChat";
import { paged } from "@/components/paged";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import type { Said } from "@/lib/ai-chat/types";
import type { AiChoice } from "@/lib/integrations/types";
import { readPage } from "@/lib/page-memory";
import { pageTitle } from "@/lib/ui-conventions";

const ASK = [
  { icon: ShieldAlert, text: "Check the whole system and tell me what needs attention" },
  { icon: Workflow, text: "Look through all my flows for conflicts and mistakes" },
  { icon: CloudDownload, text: "Update the firmware of every device that has an update" },
  { icon: BatteryWarning, text: "Which batteries are low, and which devices are offline?" },
];
const COLUMN = "mx-auto w-full max-w-4xl";

// Automations → Chat: the AI that can do everything in Tiberius. working: an answer the server is giving, asked for before
// this page was opened (again), or before the connection was lost
function Chat({ said, ais, working }: { said: Said[]; ais: AiChoice[]; working: { text: string; status: string } | null }) {
  const connects = useMay()("integrations:edit");
  const own = useAiChat({ place: "chat", url: "/api/chat", said, ais, now: () => ({}), onResult: () => {}, goesOn: () => void readPage("chat") });
  const away = !!working && !own.status;
  useEffect(() => {
    if (!away) return;
    const look = setInterval(() => void readPage("chat"), 2500);
    return () => clearInterval(look);
  }, [away]);
  const chat = away ? { ...own, messages: [...own.messages, { role: "user" as const, text: working.text }], status: working.status } : own;

  return (
    <>
      <h1 className={`${pageTitle} mb-3 shrink-0`}>Chat</h1>
      {ais.length ? (
        <AiChat chat={chat} column={COLUMN} className="flex-1" intro={
          <div className="flex flex-col gap-4 pt-2 md:pt-8">
            <p className="text-base text-muted-foreground">It knows and can do everything in Tiberius: ask, or tell it what you want done.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {ASK.map(({ icon: Icon, text }) => (
                <button key={text} type="button" onClick={() => own.ask(text)} className="flex items-center gap-3 rounded-xl border border-edge bg-card px-3.5 py-3 text-left shadow-xs transition-colors hover:bg-accent">
                  <Icon className="h-5 w-5 shrink-0 text-brand" />{text}
                </button>
              ))}
            </div>
          </div>
        } />
      ) : <EmptyState icon={MessagesSquare} title="It needs an AI" description="Connect Anthropic (Claude) or OpenAI (ChatGPT) in Integrations. Then ask here for anything in Tiberius."
        action={connects && <Button asChild><Link href="/integrations"><Sparkles className="mr-1.5 h-4 w-4" />Integrations</Link></Button>} />}
    </>
  );
}
export const ChatScreen = paged("chat", Chat, "Chat");
