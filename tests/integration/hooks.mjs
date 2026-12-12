// Module resolution for running server code under plain Node in tests:
//  - "@/x" → <repo>/src/x
//  - extensionless relative/alias imports → try .ts, .tsx, /index.ts
//  - "server-only" → an empty module (it only guards against client bundles)
import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function withExtension(filePath) {
  if (existsSync(filePath) && statSync(filePath).isFile()) return filePath;
  for (const ext of [".ts", ".tsx", ".mts", ".js"]) if (existsSync(filePath + ext)) return filePath + ext;
  for (const index of ["index.ts", "index.tsx"]) {
    const p = path.join(filePath, index);
    if (existsSync(p)) return p;
  }
  return null;
}

export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const found = withExtension(path.join(root, "src", specifier.slice(2)));
    if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const parent = path.dirname(fileURLToPath(context.parentURL));
    const found = withExtension(path.resolve(parent, specifier));
    if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
  }
  try {
    return await next(specifier, context);
  } catch (error) {
    // Packages such as next ("next/server") publish CommonJS subpaths without an exports map.
    if (error?.code === "ERR_MODULE_NOT_FOUND" && !specifier.startsWith(".") && !/\.[cm]?js$/.test(specifier)) {
      return next(`${specifier}.js`, context);
    }
    throw error;
  }
}
