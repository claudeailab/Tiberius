import assert from "node:assert/strict";
import { test } from "node:test";
import { connectHomePods, type Steps } from "@/lib/integrations/spotify-connect";
import type { Speaker } from "@/lib/integrations/types";

const app = (id: string, type: string, more = {}) => ({ id, name: `My ${id}`, type, is_active: false, volume_percent: 50, ...more });
const wait = () => ({ until: Date.now() + 60_000, phase: "open" as "open" | "playing" | "press", on: "phone" as "phone" | "computer" });

// A pretend Spotify: `at` runs at each second that passes
function home(o: { pods?: string[]; players?: ReturnType<typeof app>[]; resumes?: boolean; refuses?: boolean; at: (second: number, h: ReturnType<typeof home>) => void }) {
  const h = {
    second: 0, playing: false, players: o.players ?? [], sent: [] as string[], saved: [] as string[],
    pods: (o.pods ?? ["Kitchen"]).map((name): Speaker => ({ name, state: "pair", text: "" })),
    // Chosen in the Spotify app; moves: Spotify takes the music there
    choose(name: string, moves = true) {
      h.pods.find(p => p.name === name)!.state = "ready";
      if (moves) for (const p of h.players) p.is_active = false;
      h.players.push({ ...app(`pod-${name}`, "Speaker"), name, is_active: moves });
    },
    steps: null as unknown as Steps,
  };
  h.steps = {
    pods: () => h.pods.map(p => ({ ...p })),
    get: async path => path === "/me/player/devices" ? { devices: h.players.map(p => ({ ...p })) } : { is_playing: h.playing },
    put: async (path, body) => {
      h.sent.push(`${path}${body ? ` ${JSON.stringify(body)}` : ""}`);
      if (o.refuses) throw new Error("no");
      if (path.startsWith("/me/player/play") && !body && !o.resumes) throw new Error("nothing to go on with");
      h.playing = true;
      return null;
    },
    song: async () => "spotify:playlist:abc",
    chosen: async p => h.saved.push(p.name),
    sleep: async () => { h.second++; o.at(h.second, h); },
  };
  return h;
}

test("what played last goes on in the app that was just opened, and the HomePod is the player from then on", async () => {
  const w = wait(), h = home({ resumes: true, players: [app("laptop", "Computer")], at: (n, h) => { if (n === 4) h.players.push(app("phone", "Smartphone")); if (n === 20) { assert.equal(w.phase, "playing"); h.choose("Kitchen"); } } });
  await connectHomePods(w, h.steps);
  assert.deepEqual(h.sent, ["/me/player/play?device_id=phone"]);
  assert.deepEqual(h.saved, ["Kitchen"]);
});

test("an app with nothing to go on with gets a playlist", async () => {
  const w = wait(), h = home({ at: (n, h) => { if (n === 4) h.players.push(app("phone", "Smartphone")); if (n === 25) h.choose("Kitchen"); } });
  await connectHomePods(w, h.steps);
  assert.equal(h.sent.at(-1), '/me/player/play?device_id=phone {"context_uri":"spotify:playlist:abc"}');
});

test("a computer elsewhere and the website never start to play when Spotify opens on a phone", async () => {
  const w = wait(), h = home({ players: [app("laptop", "Computer")], at: (n, h) => { if (n === 5) h.players.push({ ...app("web", "Computer"), name: "Web Player (Chrome)" }); if (n === 30) h.choose("Kitchen"); } });
  await connectHomePods(w, h.steps);
  assert.deepEqual(h.sent, []);
});

test("Spotify refuses to start: the page asks for a song, and choosing the HomePod still works", async () => {
  const w = wait(), h = home({ refuses: true, at: (n, h) => { if (n === 2) h.players.push(app("phone", "Smartphone")); if (n === 25) { assert.equal(w.phase, "press"); h.choose("Kitchen"); } } });
  await connectHomePods(w, h.steps);
  assert.deepEqual(h.saved, ["Kitchen"]);
});

test("music already plays: nothing is started. Every HomePod is waited for, and the music moves when Spotify didn't move it", async () => {
  const w = wait(), h = home({ pods: ["Kitchen", "Bedroom"], players: [app("phone", "Smartphone", { is_active: true })], at: (n, h) => { h.playing = true; if (n === 5) h.choose("Kitchen"); if (n === 15) h.choose("Bedroom", false); } });
  await connectHomePods(w, h.steps);
  assert.equal(w.phase, "playing");
  assert.deepEqual(h.saved, ["Kitchen", "Bedroom"]);
  assert.deepEqual(h.sent, ['/me/player {"device_ids":["pod-Bedroom"],"play":true}']);
});

test("nobody chooses a HomePod: it ends by itself", async () => {
  const w = { ...wait(), until: Date.now() + 50 }, h = home({ at: () => {} });
  h.steps.sleep = () => new Promise(r => setTimeout(r, 10));
  await connectHomePods(w, h.steps);
  assert.deepEqual(h.saved, []);
});
