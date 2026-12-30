// Settings → AI Instructions: everything Tiberius tells an AI, word for word, for whoever uses Tiberius (the user: "We are
// doing this for transparency"). These are the texts the AIs get, not copies of them. tests/instructions.test.ts finds the
// files that tell an AI something, and fails when one isn't in FROM
import { dashboardTold } from "@/lib/dashboards/assistant";
import { floorplanTold } from "@/lib/floorplan/assistant";
import { chatTold } from "@/lib/chat/assistant";
import { flowTold } from "@/lib/automations/assistant";
import { notifyTold } from "@/lib/automations/ai-notify";
import { sceneTold } from "@/lib/automations/scene-assistant";
import type { AiTool } from "@/lib/integrations/ai-program";
import { IDLE, ONLY } from "@/lib/integrations/codex";
import { READS_ALOUD } from "@/lib/integrations/openai-voice";
import { abilitiesTold } from "@/lib/voice/abilities";
import { voiceTold } from "@/lib/voice/assistant";
import { handsTold } from "@/lib/voice/hands";
import { JUST_SAID, liveRules } from "@/lib/voice/live";
import { SYSTEM_RULES, systemTools } from "@/lib/voice/system";
import { talkTold } from "./converse";
import type { InstructionTopic } from "./instruction-types";
import { memoryTold } from "./memory";

export const FROM = [
  "ai-chat/converse.ts", "ai-chat/memory.ts", "automations/ai-notify.ts", "automations/assistant.ts", "automations/scene-assistant.ts", "chat/assistant.ts", "dashboards/assistant.ts",
  "floorplan/assistant.ts", "integrations/codex.ts", "integrations/openai-voice.ts", "voice/abilities.ts", "voice/assistant.ts", "voice/hands.ts", "voice/live.ts", "voice/system.ts",
];

// What a tool's fields are told to hold, with those inside them
type Schema = { description?: string; properties?: Record<string, Schema>; items?: Schema };
const fields = (s: Schema): string[] => [...Object.entries(s.properties ?? {}).flatMap(([name, f]) => [...(f.description ? [`${name}: ${f.description}`] : []), ...fields(f)]), ...(s.items ? fields(s.items) : [])];
const tools = (all: AiTool[]) => all.map(t => ({ name: t.name, text: t.description, fields: fields(t.schema as Schema) }));

const EVERYWHERE = "It also gets what is under Every chat";

export const instructions = (): InstructionTopic[] => [
  { id: "chat", title: "Chat", where: "Automations → Chat", along: `${EVERYWHERE}, what you told it to remember, and the talk so far.`,
    parts: [{ text: chatTold.rules }, { title: "While the chat has no name", text: chatTold.unnamed }], tools: tools(chatTold.tools) },
  { id: "flow", title: "Flows", where: "The AI beside a flow", along: `${EVERYWHERE} and Memory, the flow as it is now, and the names of your devices, scenes, areas, groups, flows, zones, people, phones, services and variables.`,
    parts: [{ text: flowTold.rules }], tools: tools(flowTold.tools) },
  { id: "scene", title: "Scenes", where: "The AI beside a scene", along: `${EVERYWHERE} and Memory, the scene as it is now, and the names of the devices a scene can set.`,
    parts: [{ text: sceneTold.rules }], tools: tools(sceneTold.tools) },
  { id: "dashboard", title: "Dashboards", where: "The AI beside a dashboard", along: `${EVERYWHERE} and Memory, the dashboard as it is now, and the names of your devices, scenes, areas, floorplans and people.`,
    parts: [{ text: dashboardTold.rules }], tools: tools(dashboardTold.tools) },
  { id: "floorplan", title: "Floorplans", where: "The AI beside a floorplan", along: `${EVERYWHERE}, the home as it is drawn now, and your drawing or picture.`,
    parts: [{ text: floorplanTold.rules }], tools: tools(floorplanTold.tools) },
  { id: "everywhere", title: "Every chat", where: "All the chats. Voice gets the last part", along: "When it asks for them: your devices and how they are now, their history, and whatever the person asking may see in Tiberius.",
    parts: [{ title: "In the Chat", text: handsTold.rules("chat") }, { title: "Beside a flow, and the same beside a scene, dashboard or floorplan", text: handsTold.rules("flow") }, { title: "Chats and voice. Its line about the log is only for administrators", text: SYSTEM_RULES(true) }, { title: "To ChatGPT, with every question", text: ONLY.tools }],
    tools: tools([...handsTold.tools, ...systemTools(true)]) },
  { id: "memory", title: "Memory", where: "Flows, scenes and dashboards", along: "What is remembered, and the names of your other flows, scenes or dashboards.",
    parts: [{ title: "Beside a flow, and the same beside a scene or dashboard", text: memoryTold.rules("flow") }, { title: "Once, to fill the memory from talks before version 0.1.302", text: memoryTold.learn }], tools: tools(memoryTold.tools) },
  { id: "notification", title: "Notifications", where: "The card AI writes a notification", along: "Your own instructions on the card, what happened in the flow, and your home as it is now.",
    parts: [{ text: notifyTold.rules }], tools: tools(notifyTold.tools) },
  { id: "voice", title: "Voice", where: "Speakers and the microphone button", along: "Your home as it is now, what was said before, and the last part of Every chat.",
    parts: [{ text: voiceTold.rules }, { title: "On a speaker", text: voiceTold.aloud }, { title: "On a speaker with Conversation on", text: voiceTold.on }, { title: "When something took a while", text: voiceTold.later }, { title: "Before what it has built", text: abilitiesTold.byVoice }, { title: "To OpenAI Voice, to read an answer aloud", text: READS_ALOUD }], tools: tools(voiceTold.tools) },
  { id: "talk", title: "Conversations", where: "A spoken conversation in a chat", along: "The names of your devices, scenes and areas, so that they are understood, and the talk so far.",
    parts: [{ title: "To the voice, ChatGPT's or OpenAI Voice", text: liveRules(["…"], "") }, { title: "To the AI that thinks", text: talkTold.aloud }, { title: "To the AI that thinks, with what was just said", text: JUST_SAID }, { title: "To Codex, which stays idle while ChatGPT's voice talks", text: IDLE }], tools: tools(talkTold.tools) },
  { id: "search", title: "Internet search", where: "Whenever something is looked up", along: "Only the question and the time. This AI has no tools and gets nothing about your home, so that a web page can't make it do anything.",
    parts: [{ text: abilitiesTold.looksUp }, { title: "To ChatGPT, with every search", text: ONLY.web }], tools: [] },
];
