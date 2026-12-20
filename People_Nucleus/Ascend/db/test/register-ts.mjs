// Registers ts-resolver.mjs as a module-resolution hook. Loaded via
// `node --import ./db/test/register-ts.mjs`.
import { register } from "node:module";
import { pathToFileURL } from "node:url";

register("./ts-resolver.mjs", pathToFileURL(import.meta.filename));
