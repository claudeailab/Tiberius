// On a Mac: a message sealed as Tiberius does it must open as the app does it, and say which Tiberius sent it.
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
let given = CommandLine.arguments
if given[1] == "keys" {
    print(Sealed.publicKey("check key", name: "")!, Sealed.publicKey("check key 2", name: "Beach house")!, terminator: "")
    Sealed.name("check key", "Home")
    exit(0)
}
if given[1] == "whose" {
    for sealed in given.dropFirst(2) {
        let from = Sealed.open(sealed)
        print("\\(from?.account ?? "-")|\\(from?.name ?? "-")|\\(from?.message.title ?? "-")")
    }
    exit(0)
}
if given[1] == "forget" { Sealed.forget(given[2]); exit(0) }
let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: Data(base64Encoded: given[1])!)
let message = Sealed.open(given[2], with: key)
print("\\(message?.title ?? "-")|\\(message?.body ?? "-")", terminator: "")
`);
execFileSync("swiftc", [new URL("Shared/Sealed.swift", import.meta.url).pathname, join(folder, "main.swift"), "-o", program], { stdio: "inherit" });
const raw = Buffer.concat([Buffer.alloc(32), phone.getPrivateKey()]).subarray(-32).toString("base64");
const opened = execFileSync(program, [raw, seal({ title: "Front door", body: "Open – 10 λεπτά 🚪" }, phone.getPublicKey("base64"))]).toString();
if (opened !== "Front door|Open – 10 λεπτά 🚪") throw new Error(`The app can't open what Tiberius seals: ${opened}`);
const run = (...given) => execFileSync(program, given, { timeout: 60_000 }).toString();
try {
  const [home, beach] = run("keys").split(" "), messages = [seal({ title: "A", body: "" }, home), seal({ title: "B", body: "" }, beach)];
  const whose = run("whose", ...messages);
  if (whose !== "check key|Home|A\ncheck key 2|Beach house|B\n") throw new Error(`Not told apart: ${whose}`);
  if (run("keys") !== `${home} ${beach}`) throw new Error("The keys changed");
  run("forget", "check key 2");
  if (run("whose", ...messages) !== "check key|Home|A\n-|-|-\n") throw new Error("A forgotten Tiberius can still be read, or the other can't");
} finally { for (const account of ["check key", "check key 2"]) run("forget", account); }
console.log("The app opens what Tiberius seals, and knows which one sent it");
