import { describeError, describeHttpFailure } from "@/lib/errors";
import type { AiEnd, AiQuestion } from "./ai-program";
import { setIntegrationStatus, type AiSettings, type Integration } from "./store";
import { EFFORTS, type AiModel, type AiUsage } from "./types";

// DeepSeek through its own API (api-docs.deepseek.com), with a key and a balance that is paid by use: it has no plan to sign
// in with. Like the others it gets only Tiberius's tools, or only its own web search

const API = "https://api.deepseek.com";
const FLASH = "deepseek-flash";   // the only one that searches the web
const LONGEST = 65_536;           // tokens of an answer without thinking, where 8K is its own limit: a home in 3D is longer
const WAITS = [2000, 5000, 10_000];   // ms before each new try, while it is busy

type Deepseek = Integration & { config: AiSettings };

const headers = (key: string) => ({ Authorization: `Bearer ${key}`, "Content-Type": "application/json" });
const REFUSED: Record<number, string> = {
  401: "DeepSeek doesn't accept the API key. Create a new one and enter it with Edit.",
  402: "The balance at DeepSeek is used up. Top it up there.",
};
const failure = async (res: Response) => new Error(REFUSED[res.status] ?? `DeepSeek: ${await describeHttpFailure(res)}`);

async function read<T>(key: string, path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: headers(key), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw await failure(res);
  return await res.json() as T;
}

interface Listed { id: string; name?: string; input_modalities?: string[]; effort?: { supported_levels?: string[] } }
interface Balance { is_available?: boolean; balance_infos?: { currency: string; total_balance: string }[] }

// "DeepSeek-V4.1-Flash" → "V4.1 Flash": the maker stands beside it wherever it is shown
export const deepseekModel = (m: Listed): AiModel => ({
  value: m.id, label: (m.name || m.id).replace(/^deepseek-/i, "").replace(/-/g, " "),
  efforts: ["none", ...(m.effort?.supported_levels ?? []).filter(e => e !== "none" && e in EFFORTS)],
  ...(m.input_modalities && !m.input_modalities.includes("image") ? { blind: true } : {}),
});
export const deepseekBalance = (b: Balance) => (b.balance_infos ?? []).map(x => `${x.currency === "USD" ? "$" : x.currency === "CNY" ? "¥" : `${x.currency} `}${Number(x.total_balance).toFixed(2)}`).join(" + ");

// The models the key can use, and what is left to pay with
export async function deepseekModels(key: string): Promise<{ models: AiModel[]; usage: AiUsage }> {
  const [list, balance] = await Promise.all([read<{ data: Listed[] }>(key, "/models"), read<Balance>(key, "/user/balance")]);
  if (balance.is_available === false) throw new Error(REFUSED[402]);
  return { models: list.data.map(deepseekModel), usage: { limits: [], credits: deepseekBalance(balance) } };
}

// ---- Asking it ----

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
interface Call { id: string; type: "function"; function: { name: string; arguments: string } }
interface Said { content: string; reasoning_content?: string; tool_calls?: Call[] }
interface Chunk {
  error?: { message?: string };
  choices?: { finish_reason?: string | null; delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[];
}

const withPictures = (text: string, pictures: AiQuestion["pictures"] = []): string | Part[] => !pictures.length ? text
  : [...pictures.map(p => ({ type: "image_url" as const, image_url: { url: `data:${p.type};base64,${p.data.toString("base64")}` } })), { type: "text", text }];

// What a streamed answer says, one part at a time. The lines between (": keep-alive") say nothing
async function* chunks(res: Response): AsyncGenerator<Chunk> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) if (/^data: *\{/.test(line)) yield JSON.parse(line.slice(5)) as Chunk;
  }
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  const stop = () => { clearTimeout(timer); fail(signal.reason); }, timer = setTimeout(() => { signal.removeEventListener("abort", stop); done(); }, ms);
  signal.addEventListener("abort", stop, { once: true });
});

// One request: what it said and how that ended. While it is busy, and nothing was said yet, it is asked again
async function request(key: string, body: object, q: AiQuestion): Promise<{ said: Said; end: string }> {
  for (let tries = 0; ; tries++) {
    q.signal.throwIfAborted();
    const res = await fetch(`${API}/chat/completions`, { method: "POST", headers: headers(key), body: JSON.stringify(body), signal: q.signal });
    let busy = [429, 500, 502, 503, 504].includes(res.status);
    if (!res.ok && !(busy && tries < WAITS.length)) {
      const err = await failure(res);
      if (res.status === 400 && /content exists risk/i.test(err.message)) return { said: { content: "" }, end: "content_filter" };
      throw Object.assign(err, { refused: res.status in REFUSED });
    }
    if (res.ok) {
      const said: Said = { content: "" }, calls: Call[] = [];
      let end = "";
      for await (const c of chunks(res)) {
        if (c.error) throw new Error(`DeepSeek: ${c.error.message ?? "no answer"}`);
        const choice = c.choices?.[0], d = choice?.delta;
        if (d?.reasoning_content) said.reasoning_content = (said.reasoning_content ?? "") + d.reasoning_content;
        if (d?.content) { said.content += d.content; q.text(d.content); }
        for (const t of d?.tool_calls ?? []) {
          const call = calls[t.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
          if (t.id) call.id = t.id;
          call.function.name += t.function?.name ?? "";
          call.function.arguments += t.function?.arguments ?? "";
        }
        if (choice?.finish_reason) end = choice.finish_reason;
      }
      if (calls.length) said.tool_calls = calls.filter(Boolean);
      busy = end === "insufficient_system_resource" && !said.content && tries < WAITS.length;
      if (!busy) return { said, end };
    } else await res.body?.cancel();
    q.busy();
    await pause(WAITS[tries], q.signal);
  }
}

async function answerCall(q: AiQuestion, { function: f }: Call) {
  let given: unknown;
  try { given = JSON.parse(f.arguments || "{}"); } catch { return { text: "The arguments weren't valid JSON. Call it again", failed: true }; }
  try { return await q.run(f.name, given); } catch (err) { return { text: describeError(err), failed: true }; }
}

// One question, with Tiberius's own tools, or with only its web search. Answers how it ended
export async function askDeepseek(i: Deepseek, q: AiQuestion): Promise<AiEnd> {
  const key = i.config.apiKey ?? "", blind = (model: string) => !!i.config.models?.find(m => m.value === model)?.blind;
  const eyes = i.config.models?.find(m => !m.blind)?.value ?? FLASH;
  const tools = q.web ? [{ type: "deepseek_web_search" }] : q.tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
  const messages: object[] = [{ role: "system", content: q.system }, { role: "user", content: withPictures(q.prompt, q.pictures) }];
  let model = q.web ? FLASH : q.model, pictures = !!q.pictures?.length;
  try {
    for (let round = 0; round < q.rounds; round++) {
      if (pictures && blind(model)) model = eyes;         // from the first picture on, the one that can see answers
      const { said, end } = await request(key, {
        model, messages, stream: true, ...(tools.length ? { tools } : {}), ...(q.effort ? { reasoning_effort: q.effort } : {}), ...(q.effort === "none" ? { max_tokens: LONGEST } : {}),
      }, q);
      if (i.status === "error") { i.status = "connected"; await setIntegrationStatus(i.id, "connected", i.config.modelLabel ?? null); }   // topped up meanwhile
      if (end === "content_filter") return "declined";
      if (end === "length") return "long";
      if (end === "insufficient_system_resource") throw new Error("DeepSeek is too busy right now. Send it again later");
      if (end !== "stop" && end !== "tool_calls") throw new Error("DeepSeek's answer was cut off. Send it again");
      if (!said.tool_calls?.length) return "done";
      // Everything it thought goes back with its tools' answers, or the next request is refused
      messages.push({ role: "assistant", ...said });
      for (const call of said.tool_calls) {
        const did = await answerCall(q, call);
        q.signal.throwIfAborted();
        if (did.pictures?.length) pictures = true;
        messages.push({ role: "tool", tool_call_id: call.id, content: withPictures(did.failed ? `Failed: ${did.text}` : did.text, did.pictures) });
      }
      q.text("\n");                                        // what follows is a new paragraph
    }
    return "unfinished";
  } catch (err) {
    if ((err as { refused?: boolean }).refused) await setIntegrationStatus(i.id, "error", (err as Error).message);
    throw err;
  }
}
