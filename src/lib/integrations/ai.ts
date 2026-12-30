import { SignInEnded, describeError } from "@/lib/errors";
import { getRawSetting, setRawSetting } from "@/lib/encryption";
import type { Keeper } from "./ai-program";
import { BACKUP_ENDED, CLAUDE_ENDED, claudeAccount, claudeCode, claudeModels, endClaudeSignIn } from "./claude-code";
import { deepseekModels } from "./deepseek";
import { codex, codexAccount, endCodexSignIn, openCodexVoice } from "./codex";
import { getIntegration, listIntegrations, isAiConfig, setIntegrationStatus, summarize, updateIntegration, type AiConfig, type AiSettings, type Integration, type IntegrationConfig } from "./store";
import { PATIENCE, aiName, isVoice, type AiChoice, type AiModel, type AiPlace, type AiUsage, type AiProvider, type IntegrationDevices } from "./types";

// The AI integrations (Claude, ChatGPT, DeepSeek): no devices, only a sign-in or a key, a model and its effort. What uses AI (the flow chat)
// asks here for the connected ones; with none connected it isn't shown at all.

export type AiIntegration = Integration & { config: AiConfig };

export const isAiIntegration = (i: Integration): i is AiIntegration => isAiConfig(i.config);

export const isSignedIn = (c: AiConfig) => !!(c.signIn || c.backup || c.apiKey);

export const NOT_SIGNED_IN: Record<AiProvider, string> = {
  anthropic: "Not signed in to Claude yet",
  openai: "Not signed in to ChatGPT yet",
  deepseek: "Its API key is missing",
};

// Shared by the server's bundles: one save at a time per integration
const saving = (globalThis as { __tiberiusAi?: Map<number, Promise<unknown>> }).__tiberiusAi ??= new Map();

// Saves part of the settings over what is saved now, one at a time
export function saveAi(i: Integration, patch: Partial<AiSettings>): Promise<void> {
  const next = (saving.get(i.id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const now = (await getIntegration(i.id))?.config;
    if (!now || now.provider !== i.config.provider) return;
    i.config = { ...now, ...patch } as IntegrationConfig;
    await updateIntegration(i.id, { config: i.config });
  });
  saving.set(i.id, next);
  return next;
}

const saved = async (i: Integration) => { const now = await getIntegration(i.id); return now && isAiIntegration(now) ? now.config : undefined; };

// The program's sign-in, in the integration's settings: always what is saved now
export const keeper = (i: Integration): Keeper => ({
  id: i.id,
  read: async () => (await saved(i))?.signIn,
  backup: async () => (await saved(i))?.backup?.token,
  save: (signIn, fresh) => saveAi(i, { signIn, ...(fresh ? { signedInAt: Date.now() } : {}) }),
});

// Asks the maker's program, which takes seconds to start: only for a check. What it said last is in the settings (models)
export async function aiModels(i: AiIntegration): Promise<{ models: AiModel[]; usage: AiUsage }> {
  if (!isSignedIn(i.config)) throw new SignInEnded(NOT_SIGNED_IN[i.config.provider]);
  if (i.config.provider === "deepseek") return deepseekModels(i.config.apiKey!);
  const k = keeper(i);
  if (i.config.provider === "openai") {
    const { account, ...rest } = await codexAccount(k);
    if (account !== i.config.account) await saveAi(i, { account });
    return rest;
  }
  if (!i.config.signIn) {                            // on the backup token, which doesn't say whose it is
    if (i.config.backup!.ends <= Date.now()) throw new SignInEnded(BACKUP_ENDED, true);
    return claudeModels(k);
  }
  const models = claudeModels(k);                    // at the same time: each starts the program
  models.catch(() => {});
  const who = await claudeAccount(k);
  if (!who) throw new SignInEnded(CLAUDE_ENDED);
  if (who.account !== i.config.account || who.signInEnds !== i.config.signInEnds) await saveAi(i, { account: who.account, signInEnds: who.signInEnds });
  return models;
}

// What a model may be asked with: an effort it doesn't have goes back to its maker's own
export const effortFor = (model: AiModel, effort?: string) => effort && model.efforts?.includes(effort) ? effort : undefined;

// A sign-in that is over: its page asks to sign in again. True: there is another to go on with (the backup token)
export async function aiEnded(i: AiIntegration, ended: SignInEnded): Promise<boolean> {
  // Removed meanwhile, or signed in again: this is about the sign-in before
  const now = await saved(i);
  if (!now) return false;
  if (isSignedIn(now) && (ended.backup ? now.backup?.token !== i.config.backup?.token : now.signedInAt !== i.config.signedInAt)) { i.config = now; return true; }
  await saveAi(i, ended.backup ? { backup: undefined } : { signIn: undefined, signInEnds: undefined });
  if (isSignedIn(i.config)) { console.error(`[integration:${i.config.provider}] ${i.name}: ${ended.message} The backup token is used`); return true; }
  await setIntegrationStatus(i.id, "error", ended.message);
  return false;
}

// What a connected AI says on its card
export const usedNow = (i: AiIntegration, model: AiModel) => i.config.signIn || !i.config.backup ? model.label : `${model.label}, on the backup token`;

// Another integration signed in with the same account: the browser was still signed in to it
const twinOf = async (i: AiIntegration) => i.config.account ? (await listIntegrations()).find(o => o.id !== i.id && isAiIntegration(o) && o.config.provider === i.config.provider && isSignedIn(o.config) && o.config.account === i.config.account)?.name : undefined;

// ---- ChatGPT's own voice, for conversations ----

// In every plan that is paid for (learn.chatgpt.com/docs/pricing)
const canTalk = (i: AiIntegration) => i.config.provider === "openai" && !!i.config.signIn && !!i.config.model && !/^(free|go)$/i.test(i.config.usage?.plan ?? "");
// The account whose voice holds the conversations; null: none may, or it was turned off
export const planVoice = async (): Promise<AiIntegration | null> => (await listIntegrations()).filter(isAiIntegration).find(i => canTalk(i) && i.config.talks !== false) ?? null;
export const openPlanVoice = (i: AiIntegration, talk: { sdp: string; instructions: string; before: { role: "user" | "assistant"; text: string }[] }) =>
  openCodexVoice(keeper(i), { ...talk, model: (i.config.models?.find(m => /luna|mini|nano/i.test(m.value)))?.value ?? i.config.model! });

// Its page as of the last check, without asking anything
export const savedAi = async (i: AiIntegration): Promise<IntegrationDevices> =>
  ({ integration: summarize(i), devices: [], models: i.config.models, usage: i.config.usage, twin: await twinOf(i),
    ...(canTalk(i) ? { talks: { on: i.config.talks !== false, patience: (await listIntegrations()).some(o => isVoice(o.config.provider)) ? null : i.config.patience ?? PATIENCE } } : {}) });

const FIRST_CHOICE = "opus";

// Reads the models: this is the integration's connection check. The first time, and when the chosen model is gone,
// a model is chosen: Claude's Opus, or the first one the others list
export async function loadAi(i: AiIntegration): Promise<IntegrationDevices> {
  const result = async (status: "connected" | "pending" | "error", message: string): Promise<IntegrationDevices> =>
    ({ ...await savedAi({ ...i, status, statusMessage: message, checkedAt: new Date() }), ...(status === "error" ? { error: message } : {}) });
  if (!isSignedIn(i.config)) {
    if (i.config.provider !== "deepseek") (i.config.provider === "anthropic" ? claudeCode() : codex()).catch(err => console.error(`[ai] ${describeError(err)}`));   // ready when the button is pressed
    // Never signed in: not connected. Ended: the reason stays
    const ended = i.status === "error" && i.statusMessage;
    if (!ended) await setIntegrationStatus(i.id, "pending", NOT_SIGNED_IN[i.config.provider]);
    return ended ? result("error", i.statusMessage!) : result("pending", NOT_SIGNED_IN[i.config.provider]);
  }
  try {
    const { models, usage } = await aiModels(i);
    if (!models.length) throw new Error("No models are available to this account");
    i.config = await saved(i) ?? i.config;           // a model may have been chosen meanwhile
    let model = models.find(m => m.value === i.config.model);
    // A name that follows the newest model ("opus") is another model after an update
    if (!model || model.label !== i.config.modelLabel) {
      model ??= models.find(m => m.value === FIRST_CHOICE) ?? models[0];
      await saveAi(i, { model: model.value, modelLabel: model.label, effort: effortFor(model, i.config.effort) });
    }
    if (JSON.stringify(models) !== JSON.stringify(i.config.models)) await saveAi(i, { models });
    if (JSON.stringify(usage) !== JSON.stringify(i.config.usage)) await saveAi(i, { usage });
    await setIntegrationStatus(i.id, "connected", usedNow(i, model));
    return result("connected", usedNow(i, model));
  } catch (err) {
    const message = describeError(err);
    console.error(`[integration:${i.config.provider}] ${i.name}: ${message}`);
    if (err instanceof SignInEnded) { if (await aiEnded(i, err)) return loadAi(i); } else await setIntegrationStatus(i.id, "error", message);
    return result("error", message);
  }
}

// Once a day: each program renews its sign-in when it is time, and one that is over is noticed
export async function keepAiSignedIn() {
  for (const i of await listIntegrations()) if (isAiIntegration(i) && isSignedIn(i.config)) await loadAi(i);
}

// ---- Which account answers where, for everyone ----

// Chosen in the menu of each chat; the others have the account that was connected first
const PLACES = "ai_places";
async function chosenPlaces(): Promise<Partial<Record<AiPlace, number>>> {
  try { return JSON.parse(await getRawSetting(PLACES) ?? "{}"); } catch { return {}; }
}

// The AIs that can be used now: the one chosen for this place first, then the oldest
export async function connectedAis(place?: AiPlace): Promise<AiChoice[]> {
  const [all, places] = await Promise.all([listIntegrations(), chosenPlaces()]), chosen = place && places[place];
  return all.filter(isAiIntegration).filter(i => isSignedIn(i.config) && i.config.model)
    .map(i => ({ id: i.id, provider: i.config.provider, name: i.name, account: i.config.account, model: i.config.modelLabel ?? i.config.model! }))
    .sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen) || a.id - b.id);
}

// Every model of every connected AI: "4:opus"
export async function aiThinkers(): Promise<{ value: string; label: string }[]> {
  const ais = await connectedAis(), all = await listIntegrations();
  return ais.flatMap(a => {
    const c = all.find(i => i.id === a.id)?.config;
    const models = c?.provider === a.provider && c.models?.length ? c.models : [];
    return models.map(m => ({ value: `${a.id}:${m.value}`, label: `${aiName(a, ais)} · ${m.label}` }));
  });
}

// Answers with the one it is now; undefined: it isn't connected
export async function chooseAi(place: AiPlace, id: number): Promise<AiChoice | undefined> {
  const ai = (await connectedAis()).find(a => a.id === id);
  if (!ai) return;
  // One at a time: the places share a setting (0: no integration has this id)
  const next = (saving.get(0) ?? Promise.resolve()).catch(() => {}).then(async () => setRawSetting(PLACES, JSON.stringify({ ...await chosenPlaces(), [place]: id })));
  saving.set(0, next);
  await next;
  return ai;
}

// Removed: the provider ends the sign-in. Never in the way: it says so in the log if it couldn't
export async function revokeAi(i: AiIntegration) {
  if (i.config.provider === "deepseek") return;       // a key ends only on its maker's page
  try {
    await (i.config.provider === "anthropic" ? endClaudeSignIn : endCodexSignIn)(keeper(i));
  } catch (err) { console.error(`[integration:${i.config.provider}] ${i.name}: the sign-in wasn't ended there: ${describeError(err)}`); }
}
