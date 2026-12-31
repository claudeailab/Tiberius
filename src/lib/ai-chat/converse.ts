// One question to a connected AI integration (integrations/ai.ts), with what was said before and what is being talked
// about as it is now. What the AI can do is only the tools it is given.
import { aiEnded, isAiIntegration, keeper } from "@/lib/integrations/ai";
import type { AiQuestion } from "@/lib/integrations/ai-program";
import { askClaude } from "@/lib/integrations/claude-code";
import { askCodex } from "@/lib/integrations/codex";
import { askDeepseek } from "@/lib/integrations/deepseek";
import { AI_MAKERS } from "@/lib/integrations/types";
import { SignInEnded } from "@/lib/errors";
import { getIntegration } from "@/lib/integrations/store";
import { withMemory } from "./memory";
import type { Who } from "@/lib/voice/hands";
import { justSaid } from "@/lib/voice/live";
import type { TalkAbout } from "./talks";
import { MAX_MESSAGE, type ChatEvent, type Said } from "./types";

export interface Question<T> { ai: number; user?: number; about?: { kind: TalkAbout; id: number; follow?: true };   // follow: it follows the memory but doesn't add to it (voice, where nothing shows it)
  who?: Who;   // in a chat: who asks. With it the AI can do everything else in Tiberius too (hands.ts)
  aloud?: boolean | string;   // said, and the answer is read aloud. With what was said just before (voice/live.ts)
  before: Said[]; text: string; send: (e: ChatEvent<T>) => void; signal: AbortSignal; model?: string; effort?: string }   // model, effort: instead of the integration's own
export interface Subject extends Pick<AiQuestion, "tools" | "run" | "rounds" | "pictures" | "web"> {
  system: string;
  current: string;   // what is talked about, as it is now: it goes with the question
  endings: { unfinished: string; long: string };
  other?: (id: number) => Promise<unknown>;   // another one of the same kind, as this one is told: with it the chat has the memory (memory.ts)
}

// The latest messages, as many as fit, from one of the user's. An answer without words (it failed) says nothing
function recent(before: Said[], text: string) {
  let all = before.filter(m => m.text.trim()).slice(-20);
  while (all.length && (all[0].role !== "user" || all.reduce((n, m) => n + m.text.length, text.length) > 2 * MAX_MESSAGE)) all = all.slice(1);
  return all;
}

// In the conversation mode of a chat (components/voice/Conversation.tsx)
const ALOUD = `<spoken>The user is having a conversation with you, about anything they like, as with a good friend who knows a lot and also runs their home: not only about the home, and never bring it up when they talk about something else. Be warm and at ease, have opinions and humour, and react to what they say. For what is recent, or that you aren't sure of, search the internet. Before something that takes a while, say so in a few words first, such as "Let me look". How it works: speech recognition wrote this down, so a word may be wrong, and your answer is read aloud. Then the user is listened to again. Answer as people talk, usually in one to three short sentences, longer when a story or an explanation is wanted: no lists, tables, headings, formatting or symbols. Do the work as completely as ever; of a long result say the most important. Don't end with an offer or a question. What is heard may not be meant for you, such as a television. When that is clear, or the user is finished ("thanks, that's all", "stop", "goodbye"), call end.</spoken>`;
const END = { name: "end", description: "Ends the spoken conversation.", schema: { type: "object" as const, properties: {} } };
// Shown in Configuration → AI Instructions (ai-chat/instructions.ts), as everything the AI is told must be
export const talkTold = { aloud: ALOUD, tools: [END] };

export async function converse<T>({ ai: id, about, who, aloud, before, text, send, signal, ...other }: Question<T>, prepare: () => Promise<Subject>) {
  const ai = await getIntegration(id);
  const model = ai && isAiIntegration(ai) && (other.model ?? ai.config.model);
  if (!ai || !isAiIntegration(ai) || !model) { send({ type: "error", error: "This AI isn't connected any more. Reload the page" }); return; }
  send({ type: "status", text: "Getting ready…" });
  const { system: own, current, endings, other: another, ...subject } = await prepare();
  const memory = about && another && about.kind !== "floorplan" && about.kind !== "chat" ? await withMemory({ kind: about.kind, id: about.id }, send, another, about.follow) : null;
  // Loaded only now: they build with these same chats
  const all = about && who ? await (await import("@/lib/voice/hands")).withHands(who, about, { ai: id, model: other.model, effort: other.effort }, signal, text => send({ type: "status", text })) : null;
  // The memory last, so that what comes before it stays the same for the provider's cache
  const more = [all, memory].filter(x => x !== null), system = [own, ...more.map(x => x.system)].join("\n\n");
  const rest = { ...subject, tools: [...subject.tools, ...more.flatMap(x => x.tools), ...(aloud ? [END] : [])], rounds: subject.rounds + (all ? 12 : 0), run: (async (name, given) => aloud && name === "end" ? (send({ type: "bye" }), { text: "It ends after your answer" }) : (more.find(x => x.tools.some(t => t.name === name)) ?? subject).run(name, given)) as typeof subject.run };
  // The program takes one question: what was said before goes with it
  const said = recent(before, text).map(m => `<${m.role}>\n${m.text}\n</${m.role}>`).join("\n");
  const { provider } = ai.config;
  let begun = false;   // it said or did something: asking again would do it twice
  const ask = async () => {
    const asked: AiQuestion = {
      ...rest, run: (...call) => { begun = true; return rest.run(...call); }, signal, system, model, effort: other.model ? other.effort : ai.config.effort,
      prompt: `${said ? `<conversation_so_far>\n${said}\n</conversation_so_far>\n\n` : ""}${current}${all?.current && `\n${all.current}`}${aloud ? `\n${ALOUD}${justSaid(aloud)}` : ""}\n\n${text}`,
      text: words => { begun = true; send({ type: "text", text: words }); }, busy: () => send({ type: "status", text: `${AI_MAKERS[provider].name} is busy, trying again…` }),
    };
    const ended = await (provider === "deepseek" ? askDeepseek(ai, asked) : (provider === "openai" ? askCodex : askClaude)(keeper(ai), asked));
    if (ended !== "done") send({ type: "error", error: ended === "declined" ? "The AI declined to answer this. Try to say it differently" : endings[ended] });
  };
  try { await ask(); }
  catch (err) {
    if (!(err instanceof SignInEnded) || !await aiEnded(ai, err)) throw err;
    if (begun) throw new Error("The Claude sign-in ended while it answered. Send it again");
    await ask().catch(async again => { if (again instanceof SignInEnded) await aiEnded(ai, again); throw again; });
  }
}
