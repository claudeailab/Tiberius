// On a Mac: a message sealed as Tiberius does it must open as the app does it.
// node --experimental-transform-types ios/check-sealed.mjs
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seal } from "../src/lib/notifications/seal.ts";

const phone = crypto.createECDH("prime256v1"), folder = mkdtempSync(join(tmpdir(), "sealed-")), program = join(folder, "open");
phone.generateKeys();
writeFileSync(join(folder, "main.swift"), `import CryptoKit
import Foundation
let given = CommandLine.arguments, key = try P256.KeyAgreement.PrivateKey(rawRepresentation: Data(base64Encoded: given[1])!)
let message = Sealed.open(given[2], with: key)
print("\\(message?.title ?? "-")|\\(message?.body ?? "-")", terminator: "")
`);
execFileSync("swiftc", [new URL("Shared/Sealed.swift", import.meta.url).pathname, join(folder, "main.swift"), "-o", program], { stdio: "inherit" });
const raw = Buffer.concat([Buffer.alloc(32), phone.getPrivateKey()]).subarray(-32).toString("base64");
const opened = execFileSync(program, [raw, seal({ title: "Front door", body: "Open – 10 λεπτά 🚪" }, phone.getPublicKey("base64"))]).toString();
if (opened !== "Front door|Open – 10 λεπτά 🚪") throw new Error(`The app can't open what Tiberius seals: ${opened}`);
console.log("The app opens what Tiberius seals");
