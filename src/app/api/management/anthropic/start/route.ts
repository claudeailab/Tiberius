import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { getBaseUrl } from "@/lib/base-url";
import { describeError } from "@/lib/errors";
import { isAiIntegration } from "@/lib/integrations/ai";
import { startClaudeSignIn } from "@/lib/integrations/claude-code";
import { getIntegration } from "@/lib/integrations/store";

// Sends a new tab to Claude's own sign-in, started by Claude Code (?for=backup: for the backup token; ?link=1: answers with
// its address, to open where another account is signed in). It ends with a code to paste (…/anthropic/finish)
export async function GET(req: NextRequest) {
  await requireAccess("integrations:edit");
  const base = getBaseUrl(req);
  const id = Number(req.nextUrl.searchParams.get("id"));
  const i = Number.isInteger(id) && id > 0 ? await getIntegration(id) : null;
  if (!i || !isAiIntegration(i) || i.config.provider !== "anthropic") return NextResponse.redirect(new URL("/integrations", base));
  const link = req.nextUrl.searchParams.get("link") === "1";
  try {
    const url = await startClaudeSignIn(id, req.nextUrl.searchParams.get("for") === "backup" ? "backup" : "sign-in");
    if (link) return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
    const res = NextResponse.redirect(url);
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
  } catch (err) {
    const message = describeError(err);
    console.error(`[integration:anthropic] ${i.name} sign-in: ${message}`);
    if (link) return NextResponse.json({ error: message }, { status: 502 });
    return new NextResponse(`${message}\n\nClose this tab and try again.`, { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
