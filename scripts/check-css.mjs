// Build-time guard: no colour with its transparency in hex (#rgba, #rrggbbaa, "transparent" shortened to #0000) in the built
// styles. A Shelly Wall Display's browser can't read them and drops the whole line (next.config.ts, lightningCssFeatures).
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

const built = new URL("../.next/static", import.meta.url).pathname;
const files = readdirSync(built, { recursive: true }).filter(f => f.endsWith(".css"));
const problems = files.flatMap(f => [...new Set(readFileSync(join(built, f), "utf8").match(/(?<=[:\s,(])#(?:[\da-f]{8}|[\da-f]{4})(?![\w-])/gi) ?? [])].map(c => `${f}: ${c}`));
if (!files.length || problems.length) {
  console.error(files.length ? `Colours a Shelly Wall Display can't read:\n${problems.join("\n")}` : "No built styles found");
  process.exit(1);
}
