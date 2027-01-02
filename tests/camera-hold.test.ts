import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { test } from "node:test";
import { db } from "@/lib/db";
import { missed, type Missed } from "@/lib/integrations/camera-hold";
import { reolinkVideo } from "@/lib/integrations/reolink";
import type { Integration } from "@/lib/integrations/store";

test("a camera that refuses is asked again, less and less often, and reported only when that goes on for minutes", () => {
  const all: Missed[] = [];
  let now = 0;
  for (let n = 0; n < 8; n++) { all.push(missed(all.at(-1), now)); now = all.at(-1)!.until; }
  assert.deepEqual(all.map(m => m.wait / 1000), [25, 60, 120, 240, 480, 900, 900, 900]);
  assert.deepEqual(all.map(m => m.told), [false, false, false, true, true, true, true, true]);
});

// A made-up camera that closes a connection after its first answer without saying so: the video is asked for right after a
// question, and must not go out on the connection that question left behind
test("Reolink: the video isn't asked for on a used connection", async t => {
  const none: unknown = new Proxy(() => none, { get: (_, key) => key === "then" ? (done: (rows: unknown[]) => void) => done([]) : none });
  Object.assign(db, { select: none });
  const tag = (...data: number[]) => { const b = Buffer.alloc(11 + data.length + 4); b[0] = 9; b.writeUIntBE(data.length, 1, 3); Buffer.from(data).copy(b, 11); return b; };
  const film = Buffer.concat([Buffer.from([0x46, 0x4c, 0x56, 1, 1, 0, 0, 0, 9, 0, 0, 0, 0]), tag(0x17, 0, 0, 0, 0, 1), tag(0x17, 1, 0, 0, 0, 1)]);
  const used = new WeakSet<Socket>(), asked: string[] = [];
  const value: Record<string, unknown> = { Login: { Token: { name: "t", leaseTime: 3600 } }, GetNetPort: { NetPort: { rtmpPort: 1935 } } };
  const server = createServer((req, res) => {
    if (used.has(req.socket)) { req.socket.resetAndDestroy(); return; }
    used.add(req.socket);
    if (req.url!.startsWith("/flv")) { asked.push("video"); res.writeHead(200, { "Content-Type": "video/x-flv" }).write(film); return; }
    let body = "";
    req.on("data", x => { body += x; }).on("end", () => {
      const cmds = JSON.parse(body) as { cmd: string }[];
      asked.push(...cmds.map(c => c.cmd));
      res.end(JSON.stringify(cmds.map(c => ({ cmd: c.cmd, code: 0, value: value[c.cmd] }))));
    });
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { provider: "reolink", host: `127.0.0.1:${(server.address() as AddressInfo).port}`, https: false, username: "u", password: "p" };
  const film1 = reolinkVideo({ id: 82, name: "Gate", config, status: "connected" } as unknown as Integration, 0);
  await film1.ready;
  assert.equal(film1.playing, true);
  assert.deepEqual(asked, ["Login", "GetNetPort", "video"]);
  film1.stop();
});
