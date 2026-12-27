import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { KINDS, readPrefs } from "@/lib/notifications/kinds";
import { isPhoneKey, seal } from "@/lib/notifications/seal";

test("Tiberius tells only what was chosen, whatever is stored", () => {
  assert.deepEqual(KINDS.map(k => k.value), ["offline", "integrations"]);
  for (const stored of [null, "", "{", '{"doors":true}']) assert.deepEqual(readPrefs(stored), { offline: false, integrations: false });
  assert.deepEqual(readPrefs('{"offline":true,"quiet":1}'), { offline: true, integrations: false });
});

// As ios/Shared/Sealed.swift does it
function open(sealed: string, phone: crypto.ECDH) {
  const raw = Buffer.from(sealed, "base64"), theirs = raw.subarray(0, 65);
  const key = Buffer.from(crypto.hkdfSync("sha256", phone.computeSecret(theirs), Buffer.concat([theirs, phone.getPublicKey()]), "tiberius-notification", 32));
  const box = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(65, 77));
  box.setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([box.update(raw.subarray(77, -16)), box.final()]).toString());
}

test("a notification for an iPhone is sealed for that iPhone alone, and fits", () => {
  const phone = crypto.createECDH("prime256v1"), other = crypto.createECDH("prime256v1");
  phone.generateKeys();
  other.generateKeys();
  const key = phone.getPublicKey("base64"), message = { title: "Front door", body: "Open – 10 λεπτά 🚪" };
  assert.deepEqual(open(seal(message, key), phone), message);
  assert.notEqual(seal(message, key), seal(message, key));
  assert.throws(() => open(seal(message, key), other));
  const long = seal({ title: "t".repeat(900), body: "🚪".repeat(5000) }, key);
  assert.ok(long.length <= 3400, String(long.length));
  assert.match(open(long, phone).body, /^(🚪)+…$/u);
  assert.ok(isPhoneKey(key));
  for (const bad of ["", "AAAA", Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64")]) assert.ok(!isPhoneKey(bad));
});
