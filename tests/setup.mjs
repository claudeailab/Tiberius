// Lets Node run the app's own files as they are: "@/x" is src/x, and an address without an ending is a .ts file or a
// folder's index.ts. A page's file (.tsx) is made plain JavaScript first
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// Every result reaches the runner before the process ends: --test-force-exit doesn't wait for a pipe, and a file's last
// tests went missing from the count without a word
process.stdout._handle?.setBlocking?.(true);

const src = fileURLToPath(new URL("../src/", import.meta.url));
registerHooks({
  resolve(specifier, context, next) {
    const base = specifier.startsWith("@/") ? src + specifier.slice(2)
      : /^\.\.?\//.test(specifier) && context.parentURL?.startsWith("file:") && !context.parentURL.includes("/node_modules/") ? fileURLToPath(new URL(specifier, context.parentURL)) : null;
    const file = base && [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(f => existsSync(f) && statSync(f).isFile());
    if (file) return next(pathToFileURL(file).href, context);
    try { return next(specifier, context); }
    catch (err) {   // "next/server": Next.js adds the ending itself
      if (err.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith("next/")) return next(`${specifier}.js`, context);
      throw err;
    }
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const ts = createRequire(import.meta.url)("typescript");   // only when there is one: it takes a moment to load
    const { outputText: source } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.ReactJSX } });
    return { format: "module", source, shortCircuit: true };
  },
});
