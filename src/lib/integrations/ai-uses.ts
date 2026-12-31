// Configure → AI Usage: which connected AI answers where. Each choice is kept where it always was: of the chats in ai.ts, of the
// voice with the integration that hears (speech.ts)
import { aiThinkers, connectedAis } from "./ai";
import { findEars } from "./speech";
import { listIntegrations, summarize } from "./store";
import { AI_PLACES, type AiPlace } from "./types";

export async function aiUses() {
  const [ais, all, ears] = await Promise.all([connectedAis(), listIntegrations(), findEars()]), keys = Object.keys(AI_PLACES) as AiPlace[];
  const places = Object.fromEntries(await Promise.all(keys.map(async p => [p, (await connectedAis(p))[0]?.id ?? 0]))) as Record<AiPlace, number>;
  const options = ears && ais.length ? await aiThinkers() : [], answers = ears?.config.answers ?? "";
  return {
    ais: ais.map(a => ({ ...a, number: summarize(all.find(i => i.id === a.id)!).number })), places,
    voice: ears && ais.length ? { id: ears.id, options, value: options.some(o => o.value === answers) ? answers : "" } : null,
  };
}
