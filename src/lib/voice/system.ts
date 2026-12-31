// Everything Tiberius itself can do, for the AI in a chat: each of its own addresses, called as the person who asks, so
// that their rights, the checks of what is sent and the audit log hold as on the pages. And how it works inside: its
// source, its guides and its log
import { readFileSync, readdirSync } from "fs";
import path from "path";
import { z } from "zod";
import type { AiDid, AiQuestion } from "@/lib/integrations/ai-program";
import { formatDateTime } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import type { Access } from "@/lib/permissions";
import { logLines } from "@/lib/server-log";
import { shared } from "@/lib/shared";
import { letsIn, toConfirm, type HomeNow } from "./home";
import type { Did } from "./types";

// ---- Its source and guides: they are in the image, see next.config.ts ----

const ROOT = /* turbopackIgnore: true */ process.cwd(), PLACES = ["src/lib", "src/app/api", "docs/src/content/docs"];
const files = shared("own source", () => ({ list: null as string[] | null }));
const sources = () => files.list ??= PLACES.flatMap(dir => {
  try { return (readdirSync(path.join(/* turbopackIgnore: true */ ROOT, dir), { recursive: true }) as string[]).filter(f => /\.(ts|tsx|mdx?)$/.test(f)).map(f => `${dir}/${f}`); } catch { return []; }
}).sort();
const source = (file: string) => readFileSync(path.join(/* turbopackIgnore: true */ ROOT, file), "utf8");

// Not through the AI: signing in and out, what never ends (live video, news as it happens), other chats, the wall screens' and
// phones' own addresses, and files. A page does those
const APART = /^\/api\/(auth|o365|kiosk|voice|push|live|automations\/hook|location\/(phone|here)|management\/(shelly|spotify|anthropic|openai|roborock|speech|transfer\/file))(\/|$)|\/(assistant|live|talk|token)$/;

export interface Address { path: string; methods: string[]; needs: string[]; about: string }
const addresses = shared("own addresses", () => ({ list: null as Address[] | null }));
export const allAddresses = () => addresses.list ??= sources().filter(f => /^src\/app\/api\/.*\/route\.ts$/.test(f)).flatMap(f => {
  const at = f.slice("src/app".length, -"/route.ts".length);
  if (APART.test(at)) return [];
  const text = source(f), about = [...text.matchAll(/((?:^\/\/.*\n)+)export (?:async function|const) (?:GET|POST|PUT|PATCH|DELETE)/gm)].map(m => m[1].replace(/^\/\/ ?/gm, "").replace(/\s+/g, " ").trim()).join(" · ");
  return [{ path: at, methods: [...text.matchAll(/^export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/gm)].map(m => m[1]), needs: [...new Set([...text.matchAll(/requireAccess\("([^)]*)"\)/g)].map(m => m[1].replace(/"/g, "")))], about }];
});

// ---- The tools ----

const string = { type: "string" };
export const systemTools = (admin: boolean): AiQuestion["tools"] => [
  {
    name: "api", description: "Calls Tiberius's own addresses as the user, up to 50 at once, in order. Without calls: the list of all of them, with their methods. Pictures (a camera's snapshot) are shown to you.",
    schema: {
      type: "object", properties: {
        calls: {
          type: "array", items: {
            type: "object", properties: {
              method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] }, path: { ...string, description: "With its query, from /api/" }, body: { description: "The JSON it takes" },
              what: { ...string, description: "What it does, in the user's words, for anything but GET: \"Delete the flow Evening\"" }, from: { type: "integer", description: "Where a long answer goes on" },
            }, required: ["method", "path"],
          },
        },
      },
    },
  },
  {
    name: "code", description: "How Tiberius works: its own source and its guides. find: every line with these words. path: a file, whole. Neither: the list of files.",
    schema: { type: "object", properties: { find: string, path: string, from: { type: "integer", description: "The line to start at" } } },
  },
  ...admin ? [{ name: "log", description: "The last lines of Tiberius's own log: what failed, and why. find: only the lines with these words.", schema: { type: "object" as const, properties: { find: string } } }] : [],
];

const call = z.object({ method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]), path: z.string().min(5).max(2000), body: z.unknown().optional(), what: z.string().trim().max(300).nullish(), from: z.number().int().min(0).nullish() });
type Call = z.infer<typeof call>;
const calls = z.object({ calls: z.array(call).max(50).nullish() });
const reading = z.object({ find: z.string().max(200).nullish(), path: z.string().max(300).nullish(), from: z.number().int().min(1).nullish() });
const wrong = (err: z.ZodError) => ({ text: err.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("\n"), failed: true });

const CHARACTERS = 120_000, PICTURE = /^image\/(png|jpeg|webp|gif)$/, PICTURE_BYTES = 4_000_000;
export const APART_SAYS = "This is done on its page, not here: tell the user which page";

export const inside = (address: string): URL | null => {
  let url: URL;
  try { url = new URL(address, "http://tiberius"); } catch { return null; }
  return url.host === "tiberius" && url.pathname.startsWith("/api/") && !/%2f|%5c|\/\//i.test(url.pathname) ? url : null;
};

// Whether a person agrees to it first. Only what is critical (the user: "I dont want it asking questions all the time"): work or
// a connection that is gone for good, who may sign in, everything replaced by an import, and what lets someone in now
const GONE = /^\/api\/(management\/(integrations|dashboards|floorplans)|automations\/(flows|scenes|groups))(\/|$)/, WHO = /^\/api\/(configuration\/(users|groups|m365)|management\/transfer)(\/|$)/;
export async function needsYes(c: Pick<Call, "method" | "path" | "body">, home: HomeNow): Promise<boolean> {
  if (c.method === "GET") return false;
  const at = inside(c.path)?.pathname ?? "", b = (c.body && typeof c.body === "object" ? c.body : {}) as Record<string, unknown>;
  if (WHO.test(at) || (c.method === "DELETE" && GONE.test(at))) return true;
  const [, id] = /^\/api\/management\/integrations\/(\d+)\/action$/.exec(at) ?? [];
  if (id) {
    const d = home.devices.get(`${id}:${b.deviceId}`)?.device;
    return [b.label, d?.controls.find(x => x.key === b.key)?.label].some(label => letsIn({ name: d?.name ?? String(b.deviceName), kind: d?.kind ?? "other" }, String(label ?? "")));
  }
  // A text message to somebody nobody wrote down: a number heard or read wrongly reaches a stranger, and costs money
  if (/^\/api\/management\/integrations\/\d+\/sms$/.test(at) && c.method === "POST") return !Array.isArray(b.to) || b.to.some(x => !String(x).startsWith("p:"));
  const [, what, run] = /^\/api\/automations\/(flows|scenes)\/(\d+)\/run$/.exec(at) ?? [];
  return !!run && (await toConfirm(home, { actions: [], scenes: what === "scenes" ? [Number(run)] : [], flows: what === "flows" ? [Number(run)] : [] })).length > 0;
}

interface Answer extends AiDid { status: number }
async function send(c: Call, headers: Record<string, string>, room: number, signal: AbortSignal): Promise<Answer> {
  const url = inside(c.path);
  if (!url) return { status: 0, text: "path must start with /api/", failed: true };
  if (APART.test(url.pathname)) return { status: 0, text: APART_SAYS, failed: true };
  const res = await fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}${url.pathname}${url.search}`, {
    method: c.method, redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), cache: "no-store",
    headers: { ...headers, ...(c.method === "GET" || c.body === undefined ? {} : { "content-type": "application/json" }) },
    body: c.method === "GET" || c.body === undefined ? undefined : typeof c.body === "string" ? c.body : JSON.stringify(c.body),
  });
  const to = res.headers.get("location");
  if (to) { await res.body?.cancel(); return { status: res.status, text: to.includes("no-access") ? "This user may not do this: an administrator can allow it" : to.includes("signed-out") ? "This user is signed out" : `It leads to a page (${to})`, failed: true }; }
  const type = (res.headers.get("content-type") ?? "").split(";")[0];
  if (PICTURE.test(type)) {
    const data = Buffer.from(await res.arrayBuffer());
    return data.length > PICTURE_BYTES ? { status: res.status, text: "The picture is too large", failed: true } : { status: res.status, text: "The picture is shown to you", pictures: [{ type, data }] };
  }
  if (type && !/json|^text\//.test(type)) { await res.body?.cancel(); return { status: res.status, text: `A file (${type}): only a page can take it`, failed: true }; }
  const all = await res.text(), from = c.from ?? 0, text = all.slice(from, from + room);
  return { status: res.status, failed: !res.ok, text: `${text || "(nothing)"}${from + room < all.length ? `\n… ${all.length} characters in all: ask again with from ${from + room} for more` : ""}` };
}

function read(input: unknown): AiDid {
  const r = reading.safeParse(input ?? {});
  if (!r.success) return wrong(r.error);
  const { find, path: file, from } = r.data;
  if (file) {
    if (!sources().includes(file)) return { text: `There is no such file. Those like it:\n${sources().filter(f => f.includes(path.basename(file).replace(/\.\w+$/, ""))).slice(0, 30).join("\n") || "none"}`, failed: true };
    const lines = source(file).split("\n"), start = (from ?? 1) - 1, out: string[] = [];
    let n = start;
    for (let room = 60_000; n < lines.length && (room -= lines[n].length + 1) > 0; n++) out.push(lines[n]);
    return { text: `${out.join("\n")}${n < lines.length ? `\n… goes on at line ${n + 1} of ${lines.length}` : ""}` };
  }
  if (!find?.trim()) return { text: sources().join("\n") };
  const words = find.trim().toLowerCase(), found: string[] = [];
  for (const f of sources()) for (const [n, l] of source(f).split("\n").entries()) if (l.toLowerCase().includes(words) && found.length < 200) found.push(`${f}:${n + 1}: ${l.trim().slice(0, 240)}`);
  return { text: found.join("\n") || "Nothing has these words" };
}

export interface System {
  headers: Record<string, string>; access: Access; admin: boolean; signal: AbortSignal; status: (text: string) => void;
  home: () => Promise<HomeNow>;
  waitFor: (what: string[], act: () => Promise<Did>) => AiDid;
}

// null: it isn't one of these
export async function carrySystem(s: System, name: string, input: unknown): Promise<AiDid | null> {
  if (name === "code") { s.status("Reading how Tiberius works…"); return read(input); }
  if (name === "log") {
    if (!s.admin) return { text: "Only an administrator may read the log", failed: true };
    s.status("Reading the log…");
    const prefs = await getDateTimePrefs();
    return { text: logLines((input as { find?: string } | null)?.find).map(l => `${formatDateTime(l.at, prefs)} ${l.level === "log" ? "" : `${l.level.toUpperCase()} `}${l.text}`).join("\n") || "Nothing is in the log" };
  }
  if (name !== "api") return null;
  const r = calls.safeParse(input ?? {});
  if (!r.success) return wrong(r.error);
  const list = r.data.calls ?? [];
  if (!list.length) return { text: allAddresses().map(a => `${a.methods.join(", ") || "?"} ${a.path}${a.needs.length ? ` (needs ${a.needs.join(" or ")})` : ""}${a.about ? `: ${a.about}` : ""}`).join("\n") };
  const writes = list.filter(c => c.method !== "GET"), unnamed = writes.find(c => !c.what);
  if (unnamed) return { text: `Nothing was done. Say in what, in the user's words, what ${unnamed.method} ${unnamed.path} does`, failed: true };
  if (writes.length) {
    const home = await s.home(), ask = await Promise.all(writes.map(c => needsYes(c, home)));
    if (ask.some(Boolean)) return s.waitFor(writes.map(c => c.what!), async () => {
      const done: string[] = [], failed: string[] = [];
      const still = AbortSignal.timeout(10 * 60_000);   // the question it was asked in is over by now
      for (const c of list) {
        const a = await send(c, s.headers, 4000, still).catch((err: Error) => ({ failed: true, text: err.message }));
        if (c.method !== "GET" || a.failed) (a.failed ? failed : done).push(`${c.what ?? c.path}${a.failed ? `: ${a.text}` : ""}`);
      }
      return { done, failed };
    });
  }
  s.status(writes.length ? "Doing it…" : "Looking…");
  const room = Math.max(4000, Math.floor(CHARACTERS / list.length)), answers: Answer[] = [];
  const one = (c: Call) => send(c, s.headers, room, s.signal).catch((err: Error): Answer => { s.signal.throwIfAborted(); return { status: 0, text: err.message, failed: true }; });
  // Questions a few at a time; what changes something one after the other
  if (writes.length) for (const c of list) answers.push(await one(c));
  else for (let n = 0; n < list.length; n += 5) answers.push(...await Promise.all(list.slice(n, n + 5).map(one)));
  return { text: answers.map((a, n) => `${list[n].method} ${list[n].path} → ${a.status || "not sent"}\n${a.text}`).join("\n\n"), failed: answers.every(a => a.failed), pictures: answers.flatMap(a => a.pictures ?? []) };
}

export const SYSTEM_RULES = (admin: boolean) => `Everything else in Tiberius. What none of the tools above does, these do, for the whole system:
- api calls Tiberius's own addresses, the ones its pages use, with this user's rights. Call it without calls first: it lists them all. A device's ref "4:abc" is device abc of integration 4.
- What is on a page: GET /api/pages/<home|notifications|devices|integrations|dashboards|floorplans|flows|groups|variables|memory|aiUses|scenes|areas|zones|people|security|visual>. flows has every flow whole, with its cards and how they are connected; groups and variables are what flows share, with the flows that use each. /api/automations/groups and /api/automations/variables make, change and delete them. memory is what the AI remembers (/api/management/ai-memory), aiUses which AI answers where (PUT /api/management/ai-uses). People find these on Automations → Configuration.
- Firmware updates, restarts and the other buttons and settings of a device: GET /api/pages/devices shows each device with its controls, its firmware and what else it says (an update that is there is a control, such as "Update firmware"). POST /api/management/integrations/<integration>/action with { deviceId, deviceName, key, label, value? } presses or sets one; a button has no value.
- Notifications: GET /api/pages/notifications has what is wrong or new now, what was put off (later) and what was (earlier). PUT /api/management/notices with { ids, read: true } marks them as read, read: false as unread; { ids, later: <minutes> } puts them off.
- What a camera sees: GET /api/management/integrations/<integration>/snapshot?device=<device>. You are shown the picture.
- Text messages (SMS) go through the integration SMS.to, when there is one (GET /api/pages/integrations): GET /api/management/integrations/<id>/sms has the people who can get one, the credit left and the last messages Tiberius sent, with how far each is; those other programs send with the same account are not in Tiberius. POST there with { to: ["p:<a person's id>"], message } sends one; a number works too ("+44…"). PUT { people } changes the people.
- Requests to other services (integrations of the kind rest): each is a button of its device "requests", pressed with action (key "request:<its id>"). GET, POST and PUT /api/management/integrations/<id>/requests read what came back, send one and change them. A new service is added with POST /api/management/integrations; its token or password is typed by the user on its page.
- Checking an integration again: GET /api/management/integrations/<id>/devices. Memory of what the people here want every time: /api/management/ai-memory.
- code says what an address takes and answers: read its route.ts, and what that uses, before you send it anything you aren't sure of. It also has the guides, for questions about how something is done.
${admin ? "- log has what went wrong inside Tiberius, and why. Read it when something fails or the user reports a problem.\n" : ""}- Only what is critical waits for the user's yes: removing an integration, a dashboard, a floorplan, a flow or a scene, users and sign-in, an import, opening or unlocking a door, and a text message to a number that isn't one of the saved people. The tool says so when it does. Everything else is done at once: never ask first by yourself.
- Signing in to an account (Spotify, Shelly, Claude, ChatGPT…), pairing by scanning and downloading a file are done by the user on the page. Say which page and what to press there. Never ask for a password or a key in the chat.`;
