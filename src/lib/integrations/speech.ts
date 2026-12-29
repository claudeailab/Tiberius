import { z } from "zod";
import { SignInEnded, describeError } from "@/lib/errors";
import { wav } from "@/lib/voice/sounds";
import { aiThinkers, connectedAis, planVoice } from "./ai";
import * as eleven from "./elevenlabs";
import { isElevenLabs, type ElevenLabs } from "./elevenlabs";
import { logProblem } from "./log";
import * as openai from "./openai-voice";
import { OPENAI_VOICES, isOpenAiVoice, type OpenAiVoice } from "./openai-voice";
import { getIntegration, listIntegrations, setIntegrationStatus, summarize, updateIntegration, type ElevenLabsSettings, type Integration, type IntegrationConfig } from "./store";
import { PATIENCE, PATIENCES, SPOKEN, aiName, patienceName, providerInfo, type AiChoice, type IntegrationDevices } from "./types";

// What hears and speaks: OpenAI Voice or ElevenLabs. Everything that talks or listens (lib/voice, the chats, the speakers) asks
// here and doesn't know which one it is. Who thinks is an AI integration (Anthropic or OpenAI)

export type Ears = OpenAiVoice | ElevenLabs;
export const isEars = (i: Integration): i is Ears => isOpenAiVoice(i) || isElevenLabs(i);
export const NO_EARS = "Add OpenAI Voice or ElevenLabs in Integrations first";
export const NO_AI = "Connect Anthropic or OpenAI in Integrations first";

// OpenAI's while it is there: it can also hold a conversation
export async function findEars(): Promise<Ears | null> {
  const all = (await listIntegrations()).filter(isEars);
  return all.find(isOpenAiVoice) ?? all[0] ?? null;
}

// Cut at the end of a sentence, where there is one
const LONGEST_ANSWER = 600;   // characters read aloud: the rest is on the screen
export function readAloud(text: string): string {
  const plain = text.replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  if (plain.length <= LONGEST_ANSWER) return plain;
  const cut = plain.slice(0, LONGEST_ANSWER), end = Math.max(...[". ", "! ", "? ", "; "].map(s => cut.lastIndexOf(s)));
  return end > LONGEST_ANSWER / 3 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" "));
}

export const hear = (i: Ears, sound: Blob, names: string[], signal?: AbortSignal) => isOpenAiVoice(i) ? openai.hear(i, sound, names, signal) : eleven.hear(i, sound, names, signal);

// Where a page sends the microphone's sound to get the words while they are said (components/voice/writer.ts)
export interface Writing { by: Ears["config"]["provider"]; url: string; protocols?: string[]; rate: number; names: string[] }
export const writer = async (i: Ears, names: string[], turns: boolean): Promise<Writing> => isOpenAiVoice(i)
  ? { by: "openai-voice", ...await openai.writer(i, names), rate: 24_000, names: [] } : { by: "elevenlabs", url: await eleven.writer(i, turns), rate: 16_000, names: eleven.hints(names) };

export interface Sound { type: "audio/mpeg" | "audio/wav"; file: Buffer }
export async function speak(i: Ears, text: string, signal?: AbortSignal): Promise<Sound> {
  const words = readAloud(text);
  return isOpenAiVoice(i) ? { type: "audio/wav", file: wav(await openai.speak(i, words, signal), 24_000) } : { type: "audio/mpeg", file: await eleven.speak(i, words, signal) };
}
// Plain sound, 16 kHz: for a speaker that takes only that
export async function speakPlain(i: Ears, text: string, signal?: AbortSignal): Promise<Buffer> {
  const words = readAloud(text);
  return isOpenAiVoice(i) ? openai.to16k(await openai.speak(i, words, signal)) : eleven.speak(i, words, signal, "pcm_16000");
}

// How a voice sounds
export async function sampleOf(i: Ears, voice: string): Promise<Sound | null> {
  if (isOpenAiVoice(i)) return OPENAI_VOICES.some(v => v.value === voice) ? speak({ ...i, config: { ...i.config, voice } }, "Good evening. The lights are on, and it is 21 degrees in the living room.") : null;
  const file = await eleven.sampleOf(i, voice);
  return file && { type: "audio/mpeg", file };
}

// ---- The integration ----

const save = async (i: Ears, patch: Partial<ElevenLabsSettings>) => {
  const now = await getIntegration(i.id);   // over what is saved now: a choice may have been made meanwhile
  if (!now || now.config.provider !== i.config.provider) return;
  i.config = { ...now.config, ...patch } as typeof i.config;
  await updateIntegration(i.id, { config: i.config as IntegrationConfig });
};

const voicesOf = (i: Ears) => isOpenAiVoice(i) ? OPENAI_VOICES.map(v => ({ ...v, sample: true })) : (i.config.voices ?? []).map(({ value, label, sample }) => ({ value, label, sample: !!sample }));

// Its page as of the last check, without asking anything
export async function savedSpeech(i: Ears): Promise<IntegrationDevices> {
  return { integration: summarize(i), devices: [], speech: { voices: voicesOf(i), usage: isElevenLabs(i) ? i.config.usage ?? null : null, ais: await aiThinkers(), thinks: (await thinker(i))?.label ?? null, plan: (await planVoice())?.id ?? null } };
}

// The integration's connection check
export async function loadSpeech(i: Ears): Promise<IntegrationDevices> {
  try {
    let message = "Ready to talk";
    if (isOpenAiVoice(i)) await openai.checkOpenAiVoice(i);
    else {
      const { voices, usage } = await eleven.checkElevenLabs(i);
      // The first time, and when the chosen one is gone, a voice is chosen; "" is a choice too: no voice
      const had = i.config.voice, voice = had === "" || voices.some(v => v.value === had) ? had : voices[0]?.value ?? "";
      await save(i, { voices, usage, ...(voice !== had ? { voice } : {}) });
      message = `${voices.length} voice${voices.length === 1 ? "" : "s"}`;
    }
    logProblem(`${i.id}`, "", null);
    await setIntegrationStatus(i.id, "connected", message);
    return savedSpeech({ ...i, status: "connected", statusMessage: message, checkedAt: new Date() });
  } catch (err) {
    const message = describeError(err);
    logProblem(`${i.id}`, `[integration:${i.config.provider}] ${i.name}`, message);
    await setIntegrationStatus(i.id, "error", message);
    return { ...await savedSpeech({ ...i, status: "error", statusMessage: message, checkedAt: new Date() }), error: message };
  }
}

// Its key was refused while it was used: its card says so. The AI's own sign-in ending is told by itself (ai.ts)
export async function earsEnded(i: Ears, err: unknown) {
  if (err instanceof SignInEnded && err.message.startsWith(providerInfo(i.config.provider)!.label.split(" ")[0])) await setIntegrationStatus(i.id, "error", err.message).catch(() => {});
}

// ---- Who thinks ----

// The AI that answers what is said: the one chosen for it, while it is there, else the first account. It thinks as
// little as its model can: someone is waiting
export async function thinker(i: Ears | null): Promise<{ ai: AiChoice; label: string; model?: string; effort?: string } | null> {
  const ais = await connectedAis(), [id, ...rest] = (i?.config.answers ?? "").split(":"), chosen = ais.find(a => String(a.id) === id), ai = chosen ?? ais[0];
  if (!ai) return null;
  const c = (await getIntegration(ai.id))?.config, models = c && (c.provider === "anthropic" || c.provider === "openai") ? c.models ?? [] : [];
  const model = models.find(m => m.value === (chosen ? rest.join(":") : undefined)) ?? models.find(m => c && "model" in c && m.value === c.model);
  return { ai, label: `${aiName(ai, ais)} · ${model?.label ?? ai.model}`, model: model?.value, effort: ["minimal", "low"].find(e => model?.efforts?.includes(e)) };
}

// What the pages can do. writes: put down what is said. talks: hold a conversation, with a voice that hears and speaks at the
// same time (live), or one after the other (turns). patience: seconds it listens while nobody speaks
export interface Voices { writes: boolean; talks: "live" | "turns" | null; patience: number }
export async function voices(): Promise<Voices> {
  const [ears, plan] = await Promise.all([findEars(), planVoice()]);
  return { writes: !!ears, talks: plan || (ears && isOpenAiVoice(ears)) ? "live" : ears ? "turns" : null, patience: ears?.config.patience ?? plan?.config.patience ?? PATIENCE };
}

const choice = z.object({ voice: z.string().max(100), language: z.enum(["", ...SPOKEN]), answers: z.string().max(200), patience: z.number().refine(n => PATIENCES.includes(n)) }).partial();

// Chosen on its page. Answers with what changed, for the audit log; null: it isn't there (any more)
export async function chooseSpeech(i: Ears, input: unknown): Promise<string | null> {
  const parsed = choice.safeParse(input);
  if (!parsed.success) return null;
  const { voice, language, answers, patience } = parsed.data, did: string[] = [];
  if (voice !== undefined) {
    const v = voicesOf(i).find(x => x.value === voice);
    if (!v && (voice || isOpenAiVoice(i))) return null;
    did.push(v ? `voice ${v.label}` : "no voice");
  }
  if (language !== undefined) did.push(`language ${language || "any"}`);
  if (answers !== undefined) {
    const a = answers ? (await aiThinkers()).find(x => x.value === answers) : undefined;
    if (answers && !a) return null;
    did.push(a ? `${a.label} thinks` : "the first account thinks");
  }
  if (patience !== undefined) did.push(`listens for ${patienceName(patience)}`);
  if (!did.length) return null;
  await save(i, parsed.data);
  return did.join(", ");
}
