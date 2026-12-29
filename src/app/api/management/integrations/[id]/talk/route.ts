import { PATIENCE } from "@/lib/integrations/types";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { asThem } from "@/lib/as-them";
import { getClientIp } from "@/lib/client-ip";
import { describeError } from "@/lib/errors";
import { NO_AI, NO_EARS, findEars, savedSpeech, thinker } from "@/lib/integrations/speech";
import { getIntegration } from "@/lib/integrations/store";
import { isRateLimited } from "@/lib/rate-limit";
import { answered } from "@/lib/voice/abilities";
import { answerVoice } from "@/lib/voice/assistant";
import { readHome } from "@/lib/voice/home";
import { forgetAll, forgetNote, remember, talkOf } from "@/lib/voice/memory";
import { voiceStream } from "@/lib/voice/stream";
import { MAX_TYPED, spoken, type Talk } from "@/lib/voice/types";

type Ctx = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";

// The chat with a speaker (?device=), as it was said to it or typed on its page
async function find(req: NextRequest, ctx: Ctx) {
  const i = await getIntegration(Number((await ctx.params).id) || 0);
  const device = i?.config.provider === "esphome" ? i.config.devices.find(d => d.id === req.nextUrl.searchParams.get("device")) : undefined;
  return i && device ? { i, device, speaker: `${i.id}:${device.id}` } : null;
}
const gone = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET(req: NextRequest, ctx: Ctx) {
  await requireAccess("devices");
  const f = await find(req, ctx);
  if (!f) return gone();
  const query = req.nextUrl.searchParams, ears = await findEars(), saved = ears && (await savedSpeech(ears)).speech;
  const talk = await talkOf(f.speaker, { before: Number(query.get("before")) || undefined, find: query.get("find")?.trim().slice(0, 100) || undefined });
  return NextResponse.json({ ...talk, thinks: ears && saved?.thinks ? { id: ears.id, patience: ears.config.patience ?? PATIENCE, value: saved.ais.some(a => a.value === ears.config.answers) ? ears.config.answers! : "", now: saved.thinks, ais: saved.ais } : null } satisfies Talk);
}

const asked = z.union([z.object({ text: z.string().trim().min(1).max(MAX_TYPED), aloud: spoken.optional() }), z.object({ id: z.uuid(), yes: z.boolean() })]);

// Typed: answered in writing, in the same conversation as what is said to the speaker. Or Yes or No to what waits for it
export async function POST(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("devices");
  const f = await find(req, ctx);
  if (!f) return gone();
  const parsed = asked.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  if (isRateLimited(`voice:${user.id}`, 30, 60_000)) return NextResponse.json({ error: "Too much at once. Wait a minute" }, { status: 429 });
  const ears = await findEars(), who = ears && await thinker(ears), q = parsed.data;
  if (!ears || !who) return NextResponse.json({ error: ears ? NO_AI : NO_EARS }, { status: 409 });
  if ("id" in q) {
    const w = answered(f.speaker, q.id);
    if (q.yes && !w) return NextResponse.json({ error: "That was too long ago. Ask again" }, { status: 409 });
    try {
      const did = q.yes ? await w!.act() : null;
      const reply = !did ? "Nothing was done" : [did.done.length ? `Done: ${did.done.join(", ")}` : "", did.failed.length ? `Didn't work: ${did.failed.join(", ")}` : ""].filter(Boolean).join("\n") || "Done";
      await remember(f.speaker, [{ role: "user", text: q.yes ? "Yes" : "No" }, { role: "assistant", text: reply }], { ai: who.label, typed: user.email });
      return NextResponse.json({ ok: true });
    } catch (err) { return NextResponse.json({ error: describeError(err) }, { status: 500 }); }
  }
  const ip = getClientIp(req);
  return voiceStream(req, ears, async (send, signal) => {
    const { words } = await answerVoice({ said: q.text, home: await readHome(), who, email: user.email, ip, user: user.id, access: user.access, system: { headers: asThem(req), admin: user.isAdmin }, asker: f.speaker, typed: true, aloudBefore: typeof q.aloud === "string" ? q.aloud : undefined, goodbye: q.aloud ? () => send({ type: "bye" }) : undefined, send, signal });
    if (words) send({ type: "answer", text: words });
  });
}

// Everything that was said and is remembered; ?note=: one thing it remembers
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("devices:edit");
  const f = await find(req, ctx);
  if (!f) return gone();
  const note = req.nextUrl.searchParams.get("note");
  if (note === null) await forgetAll(f.speaker); else await forgetNote(f.speaker, note);
  await logAudit({ userEmail: user.email, action: "delete", resource: "device", detail: `${f.i.name} · ${f.device.name}: ${note === null ? "all that was said to it" : "something it remembered"}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
