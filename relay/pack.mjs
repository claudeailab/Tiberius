// The service as one text for Cloudflare's API: without its comments, which nobody reads there
import { readFileSync } from "node:fs";
const lines = readFileSync(new URL("worker.js", import.meta.url), "utf8").split("\n");
process.stdout.write(lines.filter(l => !/^\s*\/\//.test(l)).map(l => l.trim().replace(/\s{2,}\/\/ .*$/, "")).filter(Boolean).join("\n"));
