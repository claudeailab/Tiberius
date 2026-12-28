import { strict as assert } from "node:assert";
import { test } from "node:test";
import { codexUsage } from "../src/lib/integrations/codex";
import { HomePodRemote, encode } from "../src/lib/airplay/remote";
import { claudeUsage } from "../src/lib/integrations/claude-code";
import { compass } from "../src/lib/integrations/weather";

test("what is used of a Claude plan, and an answer without it", () => {
  assert.deepEqual(claudeUsage({ subscription_type: "max", rate_limits: { five_hour: { utilization: 42, resets_at: "2026-01-01T10:00:00Z" }, seven_day: { utilization: null }, model_scoped: [{ display_name: "Opus", utilization: 7, resets_at: null }] } }, { organization: "Sample" }), {
    plan: "Max", workspace: "Sample", limits: [{ label: "5 hours", used: 42, resets: "2026-01-01T10:00:00.000Z" }, { label: "Week, Opus", used: 7 }],
  });
  assert.deepEqual(claudeUsage(null, { subscriptionType: "pro" }), { plan: "Pro", limits: [] });
});

test("what is used of a ChatGPT plan, one limit or many", () => {
  const w = { usedPercent: 12, windowDurationMins: 300, resetsAt: 1767261600 };
  assert.deepEqual(codexUsage({ rateLimits: { primary: w, secondary: { usedPercent: 30, windowDurationMins: 10080, resetsAt: null }, credits: { hasCredits: true, unlimited: false, balance: "5" } } }, "plus"), {
    plan: "Plus", credits: "5", limits: [{ label: "5 hours", used: 12, resets: "2026-01-01T10:00:00.000Z" }, { label: "Week", used: 30 }],
  });
  assert.deepEqual(codexUsage(null, "unknown"), { limits: [] });
});

test("where the wind comes from", () => { assert.deepEqual([0, 45, 200, 350].map(compass), ["North", "North-east", "South", "North"]); });

test("what a HomePod says of its group, its firmware and the song", () => {
  const pod = new HomePodRemote("192.0.2.70"), hear = (type: number, field: number, content: Buffer) => (pod as unknown as { receive(b: Buffer): void }).receive(encode([[1, type], [field, content]]));
  hear(37, 20, encode([[2, "Kitchen"], [28, encode([[2, "Kitchen"]])], [28, encode([[2, "Kitchen right"]])], [29, true]]));
  hear(65, 69, encode([[1, encode([[1, "Kitchen"], [23, "26.2"]])]]));
  assert.deepEqual(pod.others, ["Kitchen right"]);
  assert.deepEqual(pod.more, [{ label: "Leads its group", value: "Yes" }, { label: "Kitchen: firmware", value: "26.2" }]);
});
