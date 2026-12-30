import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { accountOf, buildConfig, integrationInput } from "@/lib/integrations/input";
import { deleteIntegration, getIntegration, listIntegrations, setIntegrationStatus, signInPath, summarize, updateIntegration } from "@/lib/integrations/store";
import { forgetLinks } from "@/lib/integrations/links";
import { restartHomepodSpotify } from "@/lib/integrations/homepod";
import { aiEnded, aiModels, effortFor, isAiIntegration, isSignedIn, revokeAi, saveAi, savedAi, usedNow } from "@/lib/integrations/ai";
import { readHearing } from "@/lib/integrations/esphome";
import { chooseSpeech, isEars, savedSpeech } from "@/lib/integrations/speech";
import { EFFORTS, PATIENCES, patienceName } from "@/lib/integrations/types";
import { SignInEnded, describeError } from "@/lib/errors";
import { loadDevices } from "@/lib/integrations";
import { forget, restart, renumber } from "@/lib/integrations/hub";
import { forgetSamples } from "@/lib/dashboards/samples";

type Ctx = { params: Promise<{ id: string }> };

async function find(ctx: Ctx) {
  const id = Number((await ctx.params).id);
  return Number.isInteger(id) && id > 0 ? getIntegration(id) : null;
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  await requireAccess(...DEVICES_SHOWN);
  const i = await find(ctx);
  if (!i) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ integration: summarize(i) });
}

// Name and credentials; saved credentials are checked straight away
export async function PUT(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("integrations:edit");
  const i = await find(ctx);
  if (!i) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = integrationInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success || parsed.data.provider !== i.config.provider) return NextResponse.json({ error: parsed.error?.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const config = await buildConfig(parsed.data, i.config);
  if (typeof config === "string") return NextResponse.json({ error: config }, { status: 400 });

  await updateIntegration(i.id, { name: parsed.data.name, config });
  // Another account (or another way into it): what was learned about the old one's devices is dropped
  if (accountOf(i.config) !== accountOf(config)) await forgetLinks(i.id);
  await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `${config.provider}: ${parsed.data.name}`, ip: getClientIp(req) });
  if (config.provider === "spotify" && i.config.provider === "spotify" && config.soloistKey !== i.config.soloistKey) await restartHomepodSpotify();
  restart(i.id);   // connections start again with the new settings
  const updated = (await getIntegration(i.id))!;
  const signIn = signInPath(i.id, config);
  if (signIn) return NextResponse.json({ integration: summarize(updated), signIn });
  return NextResponse.json(isAiIntegration(updated) && !updated.config.apiKey ? await savedAi(updated) : await loadDevices(updated));   // the form of an AI with a sign-in has only its name
}

// ElevenLabs, OpenAI Voice: the voice, the language and who thinks. An AI integration's model, one of those its account can use, and how much it thinks ("": as its maker sets it)
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("integrations:edit");
  const i = await find(ctx);
  if (i && isEars(i)) {
    const did = await chooseSpeech(i, await req.json().catch(() => null));
    if (!did) return NextResponse.json({ error: "This can't be chosen any more. Press Check" }, { status: 400 });
    await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `${i.config.provider}: ${i.name}, ${did}`, ip: getClientIp(req) });
    await readHearing();
    return NextResponse.json(await savedSpeech(i));
  }
  if (!i || !isAiIntegration(i)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const input = (await req.json().catch(() => null) ?? {}) as { model?: string; effort?: string; talks?: unknown; patience?: unknown }, { model: wanted = i.config.model, effort = i.config.effort, talks, patience } = input;
  if (talks !== undefined || patience !== undefined) {
    if (i.config.provider !== "openai" || (talks !== undefined && typeof talks !== "boolean") || (patience !== undefined && !PATIENCES.includes(patience as number))) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
    await saveAi(i, { ...(talks !== undefined ? { talks } : {}), ...(patience !== undefined ? { patience: patience as number } : {}) } as { talks?: boolean; patience?: number });
    await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `${i.config.provider}: ${i.name}, ${talks !== undefined ? `conversations with its voice ${talks ? "on" : "off"}` : `listens for ${patienceName(patience as number)}`}`, ip: getClientIp(req) });
    return NextResponse.json(await savedAi(i));
  }
  try {
    const known = isSignedIn(i.config) ? i.config.models : undefined;
    const model = (known ?? (await aiModels(i)).models).find(m => m.value === wanted);
    if (!model) return NextResponse.json({ error: "This model isn't available" }, { status: 400 });
    const used = effortFor(model, effort);
    await saveAi(i, { model: model.value, modelLabel: model.label, effort: used });
    if (!known || i.status === "connected") await setIntegrationStatus(i.id, "connected", usedNow(i, model), !known);
    await logAudit({ userEmail: user.email, action: "update", resource: "integration", detail: `${i.config.provider}: ${i.name}, model ${model.label}${used ? `, effort ${EFFORTS[used]}` : ""}`, ip: getClientIp(req) });
  } catch (err) {
    if (err instanceof SignInEnded) await aiEnded(i, err);
    return NextResponse.json({ error: describeError(err) }, { status: 424 });
  }
  return NextResponse.json({ integration: summarize((await getIntegration(i.id))!) });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await requireAccess("integrations:edit");
  const i = await find(ctx);
  if (!i) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (isAiIntegration(i)) await revokeAi(i);
  forget(i.id);
  await deleteIntegration(i.id);
  await forgetSamples(i.id);
  renumber(await listIntegrations());
  await logAudit({ userEmail: user.email, action: "delete", resource: "integration", detail: `${i.config.provider}: ${i.name}`, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
}
