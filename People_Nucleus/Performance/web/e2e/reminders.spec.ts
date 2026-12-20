import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { actAs, publishedScorecard, signInAs, yearFor } from "./helpers";

// Plan 3B end to end: a KPI left waiting brings its line manager a nudge and,
// later, the skip-level an escalation (P-02), in the app's notifications. The
// daily job is run once through the backend's dev command, standing on a day
// far enough ahead (python -m app.platform.stand_in run-reminders <day>).
// Ali Raza reports to Fatima Zaidi, who reports to Usman Tariq.

const BACKEND = path.resolve(__dirname, "../../backend");

function python(): string {
  const candidates = [
    process.env.E2E_PYTHON,
    path.join(BACKEND, ".venv", "Scripts", "python.exe"),
    path.join(BACKEND, ".venv", "bin", "python"),
  ].filter((p): p is string => Boolean(p));
  return (
    candidates.find((p) => !p.includes(path.sep) || existsSync(p)) ?? "python"
  );
}

/** Run the reminders job as if it were 08:00 Pakistan time, `days` days from now. */
function runReminders(days: number) {
  const day = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  execFileSync(
    python(),
    [
      "-m",
      "app.platform.stand_in",
      "run-reminders",
      day.toISOString().slice(0, 10),
    ],
    { cwd: BACKEND, stdio: "inherit" },
  );
}

test("a KPI left waiting nudges the manager, then reaches the skip-level", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 18);
  // Notifications from earlier runs stay in the dev database, so the name is
  // this run's own.
  const name = `Left waiting ${year} ${Date.now()}`;
  await signInAs(page, "Ayesha Rahman");
  await publishedScorecard(page, year);

  await actAs(page, "Ali Raza");
  await page.goto(`/kpis/new?year=${year}`);
  const form = page.getByRole("form", { name: "Add a KPI" });
  await form.getByLabel("KPI", { exact: true }).fill(name);
  await form.getByLabel("Links to").selectOption({ label: "Merchant growth" });
  await form.getByLabel("Weight (%)").fill("20");
  await form.getByLabel("Target").fill("400");
  await form.getByRole("button", { name: "Submit to manager" }).click();
  await expect(page.getByTestId("kpi-state")).toHaveText(
    "Waiting for agreement",
  );

  // Three days in a row, far enough ahead for both deadlines whatever the
  // limits in force; at least one is a working day unless all three are holidays.
  runReminders(60);
  runReminders(61);
  runReminders(62);

  await actAs(page, "Fatima Zaidi");
  await page.goto("/notifications");
  const nudge = page
    .getByText(new RegExp(`^Waiting for you for \\d+ working days?: ${name}$`))
    .first();
  await expect(nudge).toBeVisible();

  await actAs(page, "Usman Tariq");
  await page.goto("/notifications");
  await expect(
    page
      .getByText(
        new RegExp(`^Ali Raza's KPI has waited \\d+ working days?: ${name}$`),
      )
      .first(),
  ).toBeVisible();

  // Running it again sends nothing new for the same submission.
  runReminders(62);
  await page.reload();
  await expect(
    page.getByText(new RegExp(`KPI has waited \\d+ working days?: ${name}$`)),
  ).toHaveCount(1);
});
