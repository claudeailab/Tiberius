// Configure → AI Instructions: everything Tiberius tells an AI, word for word, for whoever uses Tiberius (the user: "We are
// doing this for transparency"). These are the texts the AIs get, not copies of them. tests/instructions.test.ts finds the
// files that tell an AI something, and fails when one isn't in FROM
import { dashboardTold } from "@/lib/dashboards/assistant";
import { floorplanTold } from "@/lib/floorplan/assistant";
import { chatTold } from "@/lib/chat/assistant";
import { flowTold } from "@/lib/automations/assistant";
import { actTold } from "@/lib/automations/ai-act";
import { notifyTold } from "@/lib/automations/ai-notify";
import { meaningsTold } from "@/lib/automations/meanings-ai";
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
import type { InstructionSection, InstructionTopic } from "./instruction-types";
import { memoryTold } from "./memory";

export const FROM = [
  "ai-chat/converse.ts", "ai-chat/memory.ts", "automations/ai-act.ts", "automations/ai-notify.ts", "automations/assistant.ts", "automations/flow-ai.ts", "automations/meanings-ai.ts", "automations/scene-assistant.ts", "chat/assistant.ts", "dashboards/assistant.ts",
  "floorplan/assistant.ts", "integrations/codex.ts", "integrations/openai-voice.ts", "voice/abilities.ts", "voice/assistant.ts", "voice/hands.ts", "voice/live.ts", "voice/system.ts",
];

// What a tool's fields are told to hold, with those inside them
type Schema = { description?: string; properties?: Record<string, Schema>; items?: Schema };
const fields = (s: Schema): string[] => [...Object.entries(s.properties ?? {}).flatMap(([name, f]) => [...(f.description ? [`${name}: ${f.description}`] : []), ...fields(f)]), ...(s.items ? fields(s.items) : [])];
const tools = (all: AiTool[]) => all.map(t => ({ name: t.name, text: t.description, fields: fields(t.schema as Schema) }));

const EVERYWHERE = "It also gets what is under Every chat";

// A text's own headings ("How to work:") are its sections; what comes before the first is the Overview. Nothing is left out
const cut = (text: string, along: string): InstructionSection[] => text.split(/\n+(?=[A-Z][^.\n]{1,24}:\n)/).map((t, n) => n ? { title: t.slice(0, t.indexOf(":")), parts: [{ text: t }] } : { title: "Overview", along, parts: [{ text: t }] });

export const instructions = (): InstructionTopic[] => {
  const chat = cut(chatTold.rules, `${EVERYWHERE}, what you told it to remember, and the talk so far.`);
  chat[0].parts.push({ title: "While the chat has no name", text: chatTold.unnamed });
  return [
    { id: "chat", title: "Chat", where: "Automations → Chat", sections: chat, tools: [{ tools: tools(chatTold.tools) }] },
    { id: "flow", title: "Flows", where: "The AI beside a flow", tools: [{ tools: tools(flowTold.tools) }],
      sections: cut(flowTold.rules, `${EVERYWHERE}, the flow as it is now, and the names of your devices, scenes, areas, groups, flows, zones, people, phones, services and variables.`) },
    { id: "scene", title: "Scenes", where: "The AI beside a scene", tools: [{ tools: tools(sceneTold.tools) }],
      sections: cut(sceneTold.rules, `${EVERYWHERE}, the scene as it is now, and the names of the devices a scene can set.`) },
    { id: "dashboard", title: "Dashboards", where: "The AI beside a dashboard", tools: [{ tools: tools(dashboardTold.tools) }],
      sections: cut(dashboardTold.rules, `${EVERYWHERE}, the dashboard as it is now, and the names of your devices, scenes, areas, floorplans and people.`) },
    { id: "floorplan", title: "Floorplans", where: "The AI beside a floorplan", tools: [{ tools: tools(floorplanTold.tools) }],
      sections: cut(floorplanTold.rules, `${EVERYWHERE} except Memory, the home as it is drawn now, and your drawing or picture.`) },
    { id: "everywhere", title: "Every chat", where: "All the chats", tools: [{ title: "Every chat", tools: tools([...handsTold.tools, ...systemTools(true)]) }, { title: "Memory", tools: tools(memoryTold.tools) }],
      sections: [
        { title: "In the Chat", along: "When it asks for them: your devices and how they are now, their history, and whatever the person asking may see in Tiberius.", parts: [{ text: handsTold.rules("chat") }] },
        { title: "Beside a page", parts: [{ title: "Beside a flow, and the same beside a scene, dashboard or floorplan", text: handsTold.rules("flow") }] },
        { title: "Chats and voice", parts: [{ title: "Its line about the log is only for administrators", text: SYSTEM_RULES(true) }, { title: "To ChatGPT, with every question", text: ONLY.tools }] },
        { title: "Memory", along: "What is remembered, and the names of your other flows, scenes or dashboards.", parts: [{ title: "Beside a flow, and the same beside a scene or dashboard", text: memoryTold.rules("flow") }, { title: "Once, to fill the memory from talks before version 0.1.302", text: memoryTold.learn }] },
      ] },
    { id: "notification", title: "Notifications", where: "The card AI writes a notification", tools: [{ tools: tools(notifyTold.tools) }],
      sections: cut(notifyTold.rules, "Your own instructions on the card, what happened in the flow, and your home as it is now.") },
    { id: "card", title: "AI cards", where: "The cards AI does something and AI answers yes or no", tools: [{ tools: tools([...notifyTold.tools, ...actTold.tools]) }],
      sections: [
        { title: "AI does something", along: "Your own words on the card, what happened in the flow, and your home as it is now.", parts: [{ text: actTold.acts }] },
        { title: "AI answers yes or no", along: "Your question, what happened in the flow, your home as it is now, and pictures of the cameras you chose.", parts: [{ text: actTold.decides }] },
      ] },
    { id: "values", title: "Values", where: "In the background, when a device comes with a value of a new name", tools: [{ tools: tools(meaningsTold.tools) }],
      sections: cut(meaningsTold.rules, "The names of the new values, what each can say and the kinds of devices that have them, and how the others were sorted. No device's name.") },
    { id: "voice", title: "Voice", where: "Speakers, the microphone button and spoken conversations", tools: [{ title: "Voice", tools: tools(voiceTold.tools) }, { title: "Conversations", tools: tools(talkTold.tools) }],
      sections: [
        { title: "Overview", along: "Your home as it is now, what was said before, and Chats and voice under Every chat.", parts: [{ text: voiceTold.rules }] },
        { title: "Now and then", parts: [{ title: "On a speaker", text: voiceTold.aloud }, { title: "On a speaker with Conversation on", text: voiceTold.on }, { title: "When something took a while", text: voiceTold.later }, { title: "Before what it has built", text: abilitiesTold.byVoice }, { title: "To OpenAI Voice, to read an answer aloud", text: READS_ALOUD }] },
        { title: "Conversations", along: "The names of your devices, scenes and areas, so that they are understood, and the talk so far.", parts: [{ title: "To the voice, ChatGPT's or OpenAI Voice", text: liveRules(["…"], "") }] },
        { title: "Who thinks", parts: [{ title: "To the AI that thinks", text: talkTold.aloud }, { title: "To the AI that thinks, with what was just said", text: JUST_SAID }, { title: "To Codex, which stays idle while ChatGPT's voice talks", text: IDLE }] },
      ] },
    { id: "search", title: "Search", where: "Whenever something is looked up on the internet", tools: [],
      sections: [{ title: "Overview", along: "Only the question and the time. This AI has no tools and gets nothing about your home, so that a web page can't make it do anything.", parts: [{ text: abilitiesTold.looksUp }, { title: "To ChatGPT, with every search", text: ONLY.web }] }] },
  ];
};
