import { NextRequest, NextResponse } from "next/server";
import { addressOpened } from "@/lib/automations/engine";

// Opened by another system to start the flows with this card, without a sign-in: the key is the secret, and it can do nothing else
async function handle(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const said = req.method === "POST" && Number(req.headers.get("content-length") ?? 0) < 10_000 ? (await req.text().catch(() => "")).trim() : "";
  const found = addressOpened((await ctx.params).key, said);
  return NextResponse.json(found ? { ok: true } : { error: "No flow that is on starts with this address" }, { status: found ? 200 : 404, headers: { "Cache-Control": "no-store" } });
}
export { handle as GET, handle as POST };
