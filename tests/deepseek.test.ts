import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import type { AiQuestion } from "@/lib/integrations/ai-program";
import { askDeepseek, deepseekBalance, deepseekModel, deepseekModels } from "@/lib/integrations/deepseek";
import { accountOf, buildConfig, integrationInput } from "@/lib/integrations/input";
import type { Integration } from "@/lib/integrations/store";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

const FLASH = { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input_modalities: ["text", "image"], effort: { supported_levels: ["low", "high", "max"] } };
const PRO = { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input_modalities: ["text"], effort: { supported_levels: ["low", "high", "max"] } };
const ai = { id: 1, status: "connected", config: { provider: "deepseek", method: "key", apiKey: "sk-test", models: [FLASH, PRO].map(deepseekModel) } } as unknown as Parameters<typeof askDeepseek>[0] & Integration;

type Body = { model: string; messages: Record<string, unknown>[]; tools?: { type: string }[]; reasoning_effort?: string; max_tokens?: number };
// Answers each request with the next of these: parts of a stream and its end, or a refusal
function answers(...all: ([object[], string | null] | number | [number, string])[]) {
  const asked: Body[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)));
    const next = all.shift()!;
    if (typeof next === "number" || typeof next[0] === "number") { const [status, message] = typeof next === "number" ? [next, "No"] : next as [number, string]; return new Response(JSON.stringify({ error: { message } }), { status }); }
    const text = [": keep-alive", ...(next[0] as object[]).map(delta => `data: ${JSON.stringify({ choices: [{ delta }] })}`), ...(next[1] ? [`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: next[1] }] })}`, "data: [DONE]"] : [])].join("\n\n") + "\n\n";
    const bytes = new TextEncoder().encode(text);   // cut anywhere, also inside a letter
    return new Response(new ReadableStream({ start(c) { for (let n = 0; n < bytes.length; n += 7) c.enqueue(bytes.slice(n, n + 7)); c.close(); } }));
  }) as typeof fetch;
  return asked;
}
function question(more: Partial<AiQuestion> = {}) {
  const heard = { text: "", busy: 0, ran: [] as unknown[] };
  const q: AiQuestion = { model: "deepseek-flash", system: "S", prompt: "P", rounds: 5, signal: new AbortController().signal, tools: [{ name: "look", description: "Looks", schema: { type: "object" } }],
    run: (name, input) => { heard.ran.push([name, input]); return { text: "It is on" }; }, text: t => { heard.text += t; }, busy: () => { heard.busy++; }, ...more };
  return { q, heard };
}
const call = (args: string) => [{ reasoning_content: "I must " }, { reasoning_content: "look" }, { content: "Φως…" }, { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "look", arguments: "" } }] }, { tool_calls: [{ index: 0, function: { arguments: args.slice(0, 4) } }] }, { tool_calls: [{ index: 0, function: { arguments: args.slice(4) } }] }];

test("DeepSeek's models and balance, in short", () => {
  assert.deepEqual(deepseekModel(FLASH), { value: "deepseek-flash", label: "V4.1 Flash", efforts: ["none", "low", "high", "max"] });
  assert.deepEqual(deepseekModel(PRO), { value: "deepseek-v4-pro", label: "V4 Pro", efforts: ["none", "low", "high", "max"], blind: true });
  assert.equal(deepseekModel({ id: "deepseek-next" }).label, "next");
  assert.equal(deepseekBalance({ balance_infos: [{ currency: "USD", total_balance: "4.5" }, { currency: "CNY", total_balance: "110.00" }] }), "$4.50 + ¥110.00");
});

test("a tool is used, and what was thought goes back with its answer", async () => {
  const asked = answers([call('{"room":"Kitchen"}'), "tool_calls"], [[{ reasoning_content: "ok" }, { content: "It is on." }], "stop"]), { q, heard } = question({ effort: "high" });
  assert.equal(await askDeepseek(ai, q), "done");
  assert.deepEqual(heard.ran, [["look", { room: "Kitchen" }]]);
  assert.equal(heard.text, "Φως…\nIt is on.");
  assert.equal(asked[0].reasoning_effort, "high");
  assert.deepEqual(asked[1].messages.slice(2), [
    { role: "assistant", content: "Φως…", reasoning_content: "I must look", tool_calls: [{ id: "c1", type: "function", function: { name: "look", arguments: '{"room":"Kitchen"}' } }] },
    { role: "tool", tool_call_id: "c1", content: "It is on" },
  ]);
});

test("arguments that can't be read, and a tool that fails, are told to it", async () => {
  const asked = answers([call('{"room":'), "tool_calls"], [call("{}"), "tool_calls"], [[{ content: "No" }], "stop"]);
  const { q } = question({ run: () => { throw new Error("It broke"); } });
  assert.equal(await askDeepseek(ai, q), "done");
  assert.match(String(asked[1].messages[3].content), /^Failed: The arguments weren't valid JSON/);
  assert.equal(asked[2].messages[5].content, "Failed: It broke");
});

test("a picture is answered by the model that can see, the web by Flash", async () => {
  const picture = { type: "image/png", data: Buffer.from("x") };
  let asked = answers([[{ content: "A house" }], "stop"]);
  await askDeepseek(ai, question({ model: "deepseek-v4-pro", pictures: [picture] }).q);
  assert.equal(asked[0].model, "deepseek-flash");
  asked = answers([call("{}"), "tool_calls"], [[{ content: "I see" }], "stop"]);
  await askDeepseek(ai, question({ model: "deepseek-v4-pro", run: () => ({ text: "Here", pictures: [picture] }) }).q);
  assert.deepEqual(asked.map(a => a.model), ["deepseek-v4-pro", "deepseek-flash"]);
  assert.deepEqual(asked[1].messages[3].content, [{ type: "image_url", image_url: { url: "data:image/png;base64,eA==" } }, { type: "text", text: "Here" }]);
  asked = answers([[{ content: "330 m" }], "stop"]);
  await askDeepseek(ai, question({ model: "deepseek-v4-pro", web: true, tools: [], effort: "none" }).q);
  assert.deepEqual([asked[0].model, asked[0].tools, asked[0].reasoning_effort, asked[0].max_tokens], ["deepseek-flash", [{ type: "deepseek_web_search" }], "none", 65_536]);
});

test("how an answer of DeepSeek ends", async () => {
  const end = async (...a: Parameters<typeof answers>) => { answers(...a); return askDeepseek(ai, question({ rounds: 2 }).q); };
  assert.equal(await end([[{ content: "a" }], "length"]), "long");
  assert.equal(await end([[], "content_filter"]), "declined");
  assert.equal(await end([400, "Content Exists Risk"]), "declined");
  assert.equal(await end([call("{}"), "tool_calls"], [call("{}"), "tool_calls"]), "unfinished");
  await assert.rejects(end([[{ content: "a" }], null]), /cut off/);
  await assert.rejects(end([400, "Bad schema"]), /^Error: DeepSeek: HTTP 400: Bad schema/);
});

test("busy: asked again, and stopped when the question is", async () => {
  answers(503, [[{ content: "Yes" }], "stop"]);
  const { q, heard } = question();
  assert.equal(await askDeepseek(ai, q), "done");
  assert.deepEqual([heard.busy, heard.text], [1, "Yes"]);
  answers(429, 429);
  const stop = new AbortController(), asked = askDeepseek(ai, question({ signal: stop.signal }).q);
  setTimeout(() => stop.abort(new Error("Stopped")), 50);
  await assert.rejects(asked, /Stopped/);
});

test("a key that is wrong or has nothing left says what to do", async () => {
  globalThis.fetch = (async () => new Response("{}", { status: 401 })) as typeof fetch;
  await assert.rejects(deepseekModels("sk-x"), /doesn't accept the API key/);
  globalThis.fetch = (async (url: string) => new Response(JSON.stringify(url.endsWith("/models") ? { data: [FLASH] } : { is_available: false, balance_infos: [] }))) as typeof fetch;
  await assert.rejects(deepseekModels("sk-x"), /balance at DeepSeek is used up/);
});

test("DeepSeek's form: a key, and what was chosen stays when it is changed", async () => {
  const input = (apiKey?: string) => integrationInput.safeParse({ provider: "deepseek", name: "DeepSeek", apiKey });
  assert.equal(input("nonsense").success, false);
  const first = await buildConfig(input("sk-test-test-test-test").data!);
  assert.deepEqual(first, { provider: "deepseek", method: "key", apiKey: "sk-test-test-test-test" });
  assert.equal(typeof await buildConfig(input("").data!), "string");
  const next = await buildConfig(input("").data!, { ...(first as object), model: "deepseek-v4-pro", effort: "low" } as never);
  assert.deepEqual(next, { provider: "deepseek", method: "key", apiKey: "sk-test-test-test-test", model: "deepseek-v4-pro", effort: "low" });
  assert.equal(accountOf(next as never), "sk-test-test-test-test");
});
