// What every AI in Tiberius can do beside what its own page is for: the voice, and the chats of flows, scenes, dashboards and
// floorplans. One list, so that what one of them can do all of them can
import { z } from "zod";
import type { AiDid, AiQuestion } from "@/lib/integrations/ai-program";
import type { Subject } from "@/lib/ai-chat/converse";
import type { TalkAbout } from "@/lib/ai-chat/talks";
import { flowRuns, getFlow } from "@/lib/automations/flows";
import { formatDateTime } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { describeError } from "@/lib/errors";
import { may, type Access, type Need } from "@/lib/permissions";
import { BUILDS, MANAGE, answered, build, building, history, lookUp, manage, managing, music, wait, type Asker, type Built } from "./abilities";
import { carryOut, described, everything, planOf, readHome, toConfirm } from "./home";
import { SYSTEM_RULES, carrySystem, systemTools } from "./system";
import type { Did } from "./types";

type Reply = AiDid;
type Tools = AiQuestion["tools"];

const text = { type: "string" }, whole = { type: "integer" };
const refs = (most: number) => ({ type: "object" as const, properties: { devices: { type: "array", items: text, description: `Up to ${most} refs` } }, required: ["devices"] });
const SET = {
  settings: { type: "array", items: { type: "object", properties: { device: text, key: text, value: { type: ["boolean", "number", "string", "null"] } }, required: ["device", "key"] } },
  scenes: { type: "array", items: whole }, flows: { type: "array", items: whole },
};
// saying: the voice's do ends its answer
export const hands = (saying?: boolean): Tools => [
  {
    name: "do", description: saying ? "Does everything that was asked, at once. Answers only with mistakes to correct." : "Acts in the home right now: sets devices, runs scenes and flows (by their numbers), all at once.",
    schema: { type: "object", properties: { ...SET, ...(saying ? { say: { type: "string", description: "Only what goes beyond what was done" }, more: { type: "boolean", description: "Another tool is still needed for what was asked" } } : {}) } },
  },
  {
    name: "build", description: "Makes a new flow, scene, dashboard or floorplan from words and saves it, changes the one with this number, or answers a question about it.",
    schema: { type: "object", properties: { what: { type: "string", enum: [...BUILDS] }, id: whole, name: { ...text, description: "A new one's name, if the user gave it" }, request: text }, required: ["what", "request"] },
  },
  MANAGE,
  { name: "look", description: "Everything some devices say, also about themselves.", schema: refs(50) },
  { name: "history", description: "What happened to some devices, newest first, with the time and who did it.", schema: refs(10) },
  { name: "runs", description: "How a flow's last runs went: when, what started each, every step it took, and why it stopped or failed.", schema: { type: "object", properties: { flow: whole }, required: ["flow"] } },
  { name: "music", description: "With search: finds songs, artists, albums and playlists on Spotify, each with what play takes. With play (and its title): plays it.", schema: { type: "object", properties: { search: text, play: text, title: text } } },
  { name: "search", description: "Asks the internet one question.", schema: { type: "object", properties: { question: text }, required: ["question"] } },
];

const wanted = z.object({ settings: z.array(z.unknown()).nullish(), scenes: z.array(z.number()).nullish(), flows: z.array(z.number()).nullish(), say: z.string().nullish(), more: z.boolean().nullish() });
const some = (most: number) => z.object({ devices: z.array(z.string()).min(1).max(most) });
const heard = z.object({ search: z.string().max(200).nullish(), play: z.string().max(200).nullish(), title: z.string().max(100).nullish() }), searched = z.object({ question: z.string().trim().min(2).max(500) });
export const wrong = (err: z.ZodError) => ({ text: err.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("\n"), failed: true });
export const numbered = (did: Did) => `${did.done.join(". ")}${did.number ? ` (number ${did.number})` : ""}`;

export async function runsOf(flow: number): Promise<string> {
  const f = await getFlow(flow);
  if (!f) return "There is no such flow";
  const [runs, prefs] = await Promise.all([flowRuns(f.id), getDateTimePrefs()]);
  return `${f.name} is turned ${f.enabled ? "on" : "off"}. Its last runs, newest first:\n${runs.slice(0, 10).map(r => `${formatDateTime(r.at, prefs)} started by: ${r.trigger}. Ended: ${r.result}\n${r.detail.slice(0, 3000)}`).join("\n\n") || "it never ran"}`;
}

export interface Hands {
  as: Asker; access: Access;
  tell: (did: Did, more?: boolean | null, say?: string | null) => Reply;                           // it was done
  waitFor: (what: string[], act: () => Promise<Did>, say?: string | null) => Reply;                // it is done once the user agrees
  made?: (what: z.infer<typeof building>, then: (b: Built) => Promise<Reply>) => Promise<Reply>;   // builds it in a way of its own
}

// One of the tools above; null: it isn't one of them
export async function carry(h: Hands, name: string, input: unknown): Promise<Reply | null> {
  const { as, access, tell, waitFor } = h, { home, signal, status } = as;
  // As on its page: who may not change something there may not have it changed by asking
  const refused = (need: Need) => may(access, need) ? null : { text: `This user may not ${need.endsWith(":edit") ? "change" : "use"} ${need.split(":")[0]} here: an administrator can allow it. Tell them so in one short sentence`, failed: true };
  if (name === "look") { const r = some(50).safeParse(input); return r.success ? { text: everything(home, r.data.devices) } : wrong(r.error); }
  if (name === "history") { const r = some(10).safeParse(input); return r.success ? refused("devices") ?? { text: await history(home, r.data.devices) } : wrong(r.error); }   // it names who did what
  if (name === "runs") { const r = z.object({ flow: z.number().int() }).safeParse(input); return r.success ? refused("flows") ?? { text: await runsOf(r.data.flow) } : wrong(r.error); }
  if (name === "search") {
    const r = searched.safeParse(input);
    if (!r.success) return wrong(r.error);
    return { text: await lookUp(as, r.data.question) };
  }
  if (name === "music") {
    const r = heard.safeParse(input);
    if (!r.success) return wrong(r.error);
    const no = r.data.play ? refused("devices") : null;
    if (no) return no;
    const found = await music(as, r.data);
    return typeof found === "string" ? { text: found } : tell(found);
  }
  if (name === "manage") {
    const r = managing.safeParse(input);
    if (!r.success) return wrong(r.error);
    const no = refused(r.data.action === "show_on_home" ? "dashboards" : `${r.data.what}s:edit` as Need);
    if (no) return no;
    const m = await manage(as, r.data);
    if (m.sure) return waitFor([m.what], m.act);
    const did = await m.act();
    tell(did, true);
    return { text: numbered(did) };
  }
  if (name === "build") {
    const r = building.safeParse(input);
    if (!r.success) return wrong(r.error);
    const no = refused(`${r.data.what}s:edit` as Need);
    if (no) return no;
    status(`Building the ${r.data.what}…`);
    const then = async ({ words: told, save }: Built): Promise<Reply> => {
      if (!save) return { text: `Nothing was made. ${told}` };
      const did = await save.act();
      tell(did, true);
      return { text: `${numbered(did)}. ${told}` };
    };
    return h.made ? h.made(r.data, then) : then(await build(as, r.data));
  }
  if (name !== "do") return null;
  const w = wanted.safeParse(input);
  if (!w.success) return wrong(w.error);
  const no = (w.data.settings?.length ? refused("devices") : null) ?? (w.data.scenes?.length ? refused("scenes") : null) ?? (w.data.flows?.length ? refused("flows") : null);
  if (no) return no;
  const planned = planOf(home, { settings: w.data.settings ?? [], scenes: w.data.scenes ?? [], flows: w.data.flows ?? [] });
  if ("errors" in planned) return { text: `Nothing was done. Correct this and call it again:\n${planned.errors.slice(0, 20).join("\n")}`, failed: true };
  const what = await toConfirm(home, planned.plan), act = () => carryOut(planned.plan, as.by, as.ip);
  if (signal.aborted) return { text: "Stopped", failed: true };
  // The rest of what was said waits with it
  if (what.length) return waitFor([...what, ...(planned.plan.actions.length + planned.plan.scenes.length + planned.plan.flows.length > what.length ? ["and everything else you asked for"] : [])], act, w.data.say);
  status("Doing it…");
  return tell(await act(), w.data.more, w.data.say);
}

// One after the other: two at the same time could do the same thing twice
export function inTurn(run: (name: string, input: unknown) => Promise<Reply>) {
  let last: Promise<unknown> = Promise.resolve();
  return (name: string, input: unknown) => { const next = last.then(() => run(name, input)); last = next.catch(() => {}); return next; };
}

// ---- In a chat ----

export interface Who { id: number; email: string; access: Access; ip?: string; isAdmin: boolean; headers: Record<string, string> }   // headers: of their request, with which Tiberius's own addresses are called for them

const RULES = (kind: TalkAbout) => `${kind === "chat" ? "The home:" : `Beyond this ${kind}. You are the same AI everywhere in Tiberius, and can do whatever can be done in it. Use these too when the user asks for it, or when what they want needs it:`}
- home shows the whole home as it is now: every device with its state and what can be set, scenes, flows, areas, dashboards, floorplans, zones and people, with the refs and numbers the other tools take. Answer questions about the home from it, and use look, history and runs for more. runs says why a flow did nothing or failed: read it before you explain that.
- do acts in the home at once. Only when the user wants something to happen now ("turn it on", "run it"), never to try what you are building.${kind === "chat" ? "" : " What is saved runs, not what is only on the page."}
- build makes or changes a flow, scene, dashboard or floorplan and saves it at once; put everything it needs to know in request.${kind === "chat" ? "" : ` What this ${kind} needs and isn't there yet (a scene, an area, a second flow) you make yourself and then use. This ${kind} itself is only changed with its own tool.`}
- manage makes areas and zones, puts devices into areas, renames, removes, and turns flows on and off. music finds and plays something by its name. search asks the internet what may have changed since you learned it.
- A tool may answer that something waits for the user's yes: then ask for it in one short question.
- What is asked is done at once. Never ask whether you should, whether to go on or for details you can choose sensibly: choose, do it, and say what you chose. Ask only when a tool says so, or when a wrong guess would do harm.
- Say afterwards what you did, in a few words. Only do what was asked.
- Never say that something can't be done, seen or checked before you have looked at all of your tools, and at the list api gives.`;
const HOME = { name: "home", description: "The whole home as it is now, with every device's state.", schema: { type: "object" as const, properties: {} } };
const YES = { name: "yes", description: "The user agreed to what waited for it: it is done now.", schema: { type: "object" as const, properties: {} } };

// Shown in Configuration → AI Instructions (ai-chat/instructions.ts), as everything the AI is told must be
export const handsTold = { rules: RULES, tools: [HOME, ...hands(), YES] };

// about: what the chat is about. ai: who answers it, also when it builds something else
export async function withHands(who: Who, about: { kind: TalkAbout; id: number }, ai: Pick<Asker, "ai" | "model" | "effort">, signal: AbortSignal, status: (text: string) => void): Promise<Pick<Subject, "system" | "tools" | "current"> & { run: (name: string, input: unknown) => Promise<Reply> }> {
  const asker = `chat ${about.kind} ${about.id} ${who.id}`, agreed = answered(asker);
  let as: Asker | undefined, asks = false;
  const asking = async (again = false) => as = as && !again ? as : { ...ai, home: await readHome(), by: who.email, ip: who.ip, user: who.id, signal, status };
  const tell = (did: Did) => ({ text: [...did.done, ...did.failed.map(f => `Didn't work: ${f}`)].join(". ") || "Done", failed: !did.done.length && did.failed.length > 0 });
  const waitFor = (what: string[], act: () => Promise<Did>) => { wait(asker, what, act, 30 * 60_000); asks = true; return { text: `Not done yet: it needs the user's yes. Ask, naming exactly this, in one short question: ${what.join(", ")}? Call nothing else now` }; };
  const run = inTurn(async (name, input) => {
    if (asks) return { text: "The user's yes is waited for. Only ask for it now", failed: true };
    try {
      if (name === "yes" && agreed) { status("Doing it…"); return tell(await agreed.act()); }
      if (name === "home") { status("Looking at the home…"); return { text: described((await asking(true)).home, who.access) }; }
      const { what, id, action } = (input ?? {}) as { what?: unknown; id?: unknown; action?: unknown };
      if (what === about.kind && id === about.id && (name === "build" || (name === "manage" && (action === "rename" || action === "delete")))) return { text: `This is the ${about.kind} of this chat: change it with its own tool. The user deletes it on its page`, failed: true };
      const system = await carrySystem({ headers: who.headers, access: who.access, admin: who.isAdmin, signal, status, home: async () => (await asking()).home, waitFor }, name, input);
      return system ?? await carry({ as: await asking(), access: who.access, tell, waitFor }, name, input) ?? { text: "No such tool", failed: true };
    } catch (err) { if (signal.aborted) throw err; return { text: describeError(err), failed: true }; }
  });
  return {
    system: `${RULES(about.kind)}\n\n${SYSTEM_RULES(who.isAdmin)}`, tools: [HOME, ...hands(), ...systemTools(who.isAdmin), ...(agreed ? [YES] : [])], run,
    current: agreed ? `<waiting_for_yes>${agreed.what.join(", ")}. If the user agrees now, call yes. If not, it is forgotten</waiting_for_yes>` : "",
  };
}
