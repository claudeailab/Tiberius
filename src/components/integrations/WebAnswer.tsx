import { cn } from "@/lib/utils";

export interface WebAnswered { status: number; ok: boolean; text: string }

// What came back from a web request that was tried
export function WebAnswer({ answer }: { answer: WebAnswered }) {
  let text = answer.text.trim();
  try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON: as it is */ }
  return (
    <div role="status" className="flex min-w-0 flex-col gap-1.5">
      <span className={cn("text-sm font-medium", answer.ok ? "text-success" : "text-destructive")}>{answer.ok ? "It worked" : answer.status === 401 || answer.status === 403 ? "The sign-in was refused" : "It was refused"} · answered {answer.status}</span>
      {text ? <pre className="max-h-48 overflow-auto rounded-lg border border-edge bg-muted/40 px-3 py-2 text-xs whitespace-pre-wrap wrap-anywhere">{text}</pre> : <span className="text-sm text-muted-foreground">The answer is empty</span>}
    </div>
  );
}
