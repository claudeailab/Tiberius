import assert from "node:assert/strict";
import { test } from "node:test";
import { mediaOf, playsHere, type ConnectDevice, type Playback } from "@/lib/integrations/spotify";

const player = (id: string, name: string, more = {}): ConnectDevice => ({ id, name, type: "Speaker", is_active: false, volume_percent: 30, ...more });
const song = (device: ConnectDevice): Playback => ({ device, is_playing: true, item: { name: "Song", duration_ms: 1000 } });
const kitchen = player("k", "Kitchen"), phone = player("p", "A phone", { type: "Smartphone", is_active: true });

test("Spotify: music on a phone or in a car changes nothing about the chosen speakers", () => {
  const choice = { id: "k", name: "Kitchen" }, there = song(phone), here = song({ ...kitchen, id: "new", is_active: true });
  assert.equal(playsHere(there, choice), false);
  assert.equal(playsHere(here, choice), true);             // Spotify gave it a new id
  const m = mediaOf(playsHere(there, choice) ? there : null, [kitchen, phone], true, choice);
  assert.deepEqual([m.state, m.source, m.title, m.volume], ["idle", "k", undefined, 30]);
  assert.ok(m.supports.includes("play"));
  assert.equal(mediaOf(here, [kitchen], true, choice).title, "Song");
  // The chosen one away, and only the phone there: still the chosen one
  assert.equal(mediaOf(null, [phone], true, choice).source, "k");
});

test("Spotify: before anything is chosen what plays is shown, and nothing starts on just any player", () => {
  assert.equal(playsHere(song(phone)), true);
  assert.deepEqual(mediaOf(null, [kitchen, phone], true).supports, ["source"]);
  assert.deepEqual(mediaOf(null, [kitchen], true).supports, ["play", "source"]);
});
