// A connected AI asked by a flow's card: what it is told of the flow and the home, how it looks around, and that it ends in time
import { describeError } from "@/lib/errors";
import { cameraSnapshot } from "@/lib/integrations/camera";
import { connectedAis } from "@/lib/integrations/ai";
import type { AiDid, AiTool } from "@/lib/integrations/ai-program";
import { getIntegration } from "@/lib/integrations/store";
import { ANY_AI } from "@/lib/integrations/types";
import { EVERYTHING } from "@/lib/permissions";
import { z } from "zod";
import type { Asker } from "@/lib/voice/abilities";
import type { HomeNow } from "@/lib/voice/home";

const PATIENCE = 150_000, PICTURE_BYTES = 3_700_000;   // a larger picture is more than an AI takes

const refs = z.object({ devices: z.array(z.string()).min(1).max(50) }), shown = z.object({ cameras: z.array(z.string()).min(1).max(4) });
const many = (most: number, of: string) => ({ type: "array", items: { type: "string" }, description: `Up to ${most} refs of ${of}` });
export const LOOKS: AiTool[] = [
  { name: "look", description: "Everything some devices say now, also about themselves.", schema: { type: "object", properties: { devices: many(50, "devices") }, required: ["devices"] } },
  { name: "history", description: "The last 25 changes of each device, with their times.", schema: { type: "object", properties: { devices: many(50, "devices") }, required: ["devices"] } },
  { name: "see", description: "Shows you what cameras see now, as pictures.", schema: { type: "object", properties: { cameras: many(4, "devices of the kind camera") }, required: ["cameras"] } },
];

// What cameras see now. One that doesn't answer is said
export async function seen(home: HomeNow, cameras: string[]): Promise<AiDid & { pictures: NonNullable<AiDid["pictures"]> }> {
  const all = await Promise.all(cameras.map(async ref => {
    const d = home.devices.get(ref);
    if (d?.device.kind !== "camera") return { said: `${ref}: no such camera` };
    const shot = await cameraSnapshot(await getIntegration(d.integrationId), d.device.id), data = shot.ok ? Buffer.from(await shot.arrayBuffer()) : null;
    if (!data) return { said: `${d.device.name}: ${((await shot.json().catch(() => null)) as { error?: string } | null)?.error ?? "it didn't answer"}` };
    return data.length > PICTURE_BYTES ? { said: `${d.device.name}: its picture is too large` } : { said: d.device.name, picture: { type: shot.headers.get("content-type") ?? "image/jpeg", data } };
  }));
  const got = all.filter(x => x.picture), missed = all.filter(x => !x.picture);
  return { text: [...got.map((x, n) => `Picture ${n + 1}: ${x.said}`), ...missed.map(x => `No picture of ${x.said}`)].join("\n"), failed: !got.length, pictures: got.map(x => x.picture!) };
}

export interface FlowNow { ai: number; flow: string; trigger: string; steps: string[]; answer?: string }   // ai 0: the first account
export interface FlowQuestion extends FlowNow {
  system: string; text: string; tools: AiTool[]; rounds: number; see?: string[];
  run?: (name: string, input: unknown, as: Asker) => Promise<AiDid | null>;   // the card's own tools; null: not one of them
}

// Its last words. What it said before using a tool isn't its answer
export async function askInFlow({ ai, flow, trigger, steps, answer, system, text, tools, rounds, see, run }: FlowQuestion): Promise<string> {
  const ais = await connectedAis(), chosen = ai ? ais.find(a => a.id === ai) : ais[0];
  if (!chosen) throw new Error(ai ? "its AI isn't connected any more" : `no AI is connected (${ANY_AI}, in Integrations)`);
  // Loaded only now: they run flows themselves, so they need this file's own users to be loaded first
  const [{ converse }, { described, everything, readHome }, { history, lookUp }, { runsOf }] = await Promise.all([import("@/lib/ai-chat/converse"), import("@/lib/voice/home"), import("@/lib/voice/abilities"), import("@/lib/voice/hands")]);
  const home = await readHome(), signal = AbortSignal.timeout(PATIENCE), as: Asker = { ai: chosen.id, home, by: `Flow: ${flow}`, signal, status: () => {} };
  const eyes = see?.length ? await seen(home, see) : null;
  if (eyes?.failed) throw new Error(eyes.text);
  let words = "", problem = "";
  await converse({
    ai: chosen.id, before: [], text, signal,
    send: e => { if (e.type === "text") words += e.text; else if (e.type === "error") problem = e.error; },
  }, async () => ({
    system, tools, rounds, pictures: eyes?.pictures,
    current: `${described(home, EVERYTHING)}\n\n<what_happened>\nFlow: ${flow}\nStarted by: ${trigger}\n${steps.length ? `Done so far:\n${steps.join("\n")}` : "Nothing was done before this"}${answer === undefined ? "" : `\nThe answer, message or text it was given:\n${answer}`}\n</what_happened>${eyes ? `\n<pictures>\n${eyes.text}\n</pictures>` : ""}`,
    run: async (name: string, input: unknown) => {
      words = "";
      try {
        const own = await run?.(name, input, as);
        if (own) return own;
        if (name === "runs") { const r = z.object({ flow: z.number().int() }).safeParse(input); return r.success ? { text: await runsOf(r.data.flow) } : { text: "flow must be a number", failed: true }; }
        if (name === "search") { const r = z.object({ question: z.string().trim().min(2).max(500) }).safeParse(input); return r.success ? { text: await lookUp(as, r.data.question) } : { text: "question must be a sentence", failed: true }; }
        if (name === "see") { const r = shown.safeParse(input); return r.success ? await seen(home, r.data.cameras) : { text: "cameras must be a list of 1 to 4 refs", failed: true }; }
        const asked = refs.safeParse(input);
        if (!asked.success) return { text: "devices must be a list of 1 to 50 refs", failed: true };
        return { text: name === "history" ? await history(home, asked.data.devices) : everything(home, asked.data.devices) };
      } catch (err) { if (signal.aborted) throw err; return { text: describeError(err), failed: true }; }
    },
    endings: { unfinished: "it didn't finish", long: "its answer was too long" },
  })).catch(err => { throw signal.aborted ? new Error("it took too long") : err; });
  if (problem || signal.aborted) throw new Error(problem || "it took too long");
  return words.trim();
}
