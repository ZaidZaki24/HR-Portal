import { execFileSync } from "node:child_process";
import path from "node:path";

import { backendPython } from "./helpers";

/**
 * Before the browser tests: clear plan years 2030 and later, which the tests
 * create scorecards and team KPIs in, so every run starts clean. Real years
 * are never touched (backend: python -m app.platform.stand_in clear-test-years).
 *
 * E2E_PYTHON overrides which Python runs it; otherwise the backend's virtual
 * environment, then "python".
 */
export default function globalSetup() {
  execFileSync(
    backendPython(),
    ["-m", "app.platform.stand_in", "clear-test-years"],
    {
      cwd: path.resolve(__dirname, "../../backend"),
      stdio: "inherit",
    },
  );
}
