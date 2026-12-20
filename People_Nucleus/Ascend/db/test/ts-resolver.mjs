/* ==================================================================== *
 * A resolver hook so plain Node can import the app's TypeScript modules.
 *
 * `src/lib/server/*.ts` imports siblings extensionlessly (`./config`),
 * which is what the Next.js bundler expects. Node's ESM resolver requires
 * a real file, so it looks for `./config` and gives up.
 *
 * Rather than rewrite the application's import style to suit a test, this
 * maps extensionless relative specifiers onto their `.ts` file. Node 22
 * strips the types itself via --experimental-strip-types.
 * ==================================================================== */

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(".") && !/\.[mc]?[jt]s$/.test(specifier)) {
    try {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return nextResolve(`${specifier}.ts`, context);
      }
    } catch {
      // Fall through to the default resolver and let it report the error.
    }
  }
  return nextResolve(specifier, context);
}
