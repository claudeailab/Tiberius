import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { db } from "@/lib/db";
import { firmwareOf, updateButton } from "@/lib/integrations/firmware";
import { listReolinkDevices, reolinkAction } from "@/lib/integrations/reolink";
import type { Integration, ReolinkConfig } from "@/lib/integrations/store";

// A made-up camera with newer firmware: it is offered, installed when told to, and says how far it is
test("Reolink: new firmware is installed from here", { timeout: 60_000 }, async t => {
  const none: unknown = new Proxy(() => none, { get: (_, key) => key === "then" ? (done: (rows: unknown[]) => void) => done([]) : none });
  Object.assign(db, { select: none, insert: none, update: none });
  const told: string[] = [];
  const answer: Record<string, unknown> = {
    Login: { Token: { name: "t", leaseTime: 3600 } }, GetAbility: { Ability: { upgrade: { ver: 2 }, reboot: { ver: 1 }, abilityChn: [{}] } },
    GetDevInfo: { DevInfo: { model: "RLC-0", name: "Drive", firmVer: "v3.0.0", channelNum: 1, type: "IPC" } }, CheckFirmware: { newFirmware: 1 }, UpgradeOnline: { rspCode: 200 }, UpgradeStatus: { Status: { Persent: 40 } },
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", x => { body += x; }).on("end", () => {
      const cmds = JSON.parse(body) as { cmd: string }[];
      told.push(...cmds.map(c => c.cmd));
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(cmds.map(c => answer[c.cmd] ? { cmd: c.cmd, code: 0, value: answer[c.cmd] } : { cmd: c.cmd, code: 1, error: { rspCode: -9, detail: "not support" } })));
    });
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const config = { provider: "reolink", host: `127.0.0.1:${(server.address() as AddressInfo).port}`, https: false, username: "u", password: "p" } as unknown as ReolinkConfig;
  const read = async () => (await listReolinkDevices({ id: 81, name: "Drive", config, status: "connected" } as unknown as Integration))[0];
  const real = globalThis.setTimeout;   // what is asked half a minute later, and each five seconds, is asked at once
  globalThis.setTimeout = ((f: () => void, ms: number, ...x: unknown[]) => real(f, ms === 30_000 || ms === 5000 ? 5 : ms, ...x as [])) as typeof setTimeout;
  t.after(() => { globalThis.setTimeout = real; });

  await read();
  await new Promise(done => real(done, 150));
  const offered = await read();
  assert.equal(firmwareOf(offered)?.state, "newer");
  assert.equal(updateButton(offered)?.key, "sys:update");
  await reolinkAction(config, "0", "sys:update", undefined);
  await new Promise(done => real(done, 100));
  const busy = await read();
  assert.ok(told.includes("UpgradeOnline"));
  assert.deepEqual([firmwareOf(busy)?.state, firmwareOf(busy)?.progress, updateButton(busy)], ["busy", 40, undefined]);
  answer.UpgradeStatus = { Status: { Persent: 100 } };
  Object.assign(answer, { CheckFirmware: { newFirmware: 0 } });
  (answer.GetDevInfo as { DevInfo: { firmVer: string } }).DevInfo.firmVer = "v3.1.0";
  await new Promise(done => real(done, 100));
  await read();
  await new Promise(done => real(done, 100));
  assert.equal(firmwareOf(await read())?.state, "current");
});
