import assert from "node:assert/strict";
import { test } from "node:test";
import { describeError } from "@/lib/errors";

const raw = (message: string, more: Record<string, unknown>) => Object.assign(new Error(message), more);

test("what the network says is told in words", () => {
  assert.match(describeError(raw("connect EHOSTUNREACH 192.0.2.7:80", { code: "EHOSTUNREACH", address: "192.0.2.7" })), /^192\.0\.2\.7 can't be reached/);
  assert.match(describeError(new TypeError("fetch failed", { cause: raw("getaddrinfo ENOTFOUND api.example.com", { code: "ENOTFOUND", hostname: "api.example.com" }) })), /^api\.example\.com couldn't be found/);
  assert.match(describeError(raw("getaddrinfo ENOTFOUND undefined", { code: "ENOTFOUND" })), /^Its address couldn't be found/);
  assert.match(describeError(new TypeError("fetch failed", { cause: raw("Connect Timeout Error", { code: "UND_ERR_CONNECT_TIMEOUT" }) })), /^It didn't answer in time$/);
});

test("an integration's own words stay", () => {
  assert.equal(describeError(raw("The camera takes no RTSP connection", { code: "ECONNREFUSED" })), "The camera takes no RTSP connection (ECONNREFUSED)");
  assert.equal(describeError(new Error("Wrong password")), "Wrong password");
});
