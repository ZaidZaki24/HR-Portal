import { existsSync } from "node:fs";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

function personOption(page: Page, displayName: string) {
  return page.getByRole("option", { name: new RegExp(`^${displayName}`) });
}

/** Switch person from the header switcher, as a user would. */
export async function actAs(page: Page, displayName: string) {
  await page.getByTestId("person-switcher").click();
  await personOption(page, displayName).click();
  await expect(page.getByTestId("person-switcher")).toContainText(displayName);
}

/** Start at home and pick someone from the sign-in list. */
export async function signInAs(page: Page, displayName: string) {
  await page.goto("/");
  await personOption(page, displayName).click();
  await expect(page.getByTestId("person-switcher")).toContainText(displayName);
}

/**
 * Wait until React has hydrated an element. Form fields are registered on
 * the client, so hydration writes their default values back into the DOM: a
 * choice made before it (seen on the phone run) is silently undone.
 */
export async function waitForHydration(locator: Locator) {
  await expect
    .poll(() =>
      locator.evaluate((el) =>
        Object.keys(el).some((key) => key.startsWith("__reactProps$")),
      ),
    )
    .toBe(true);
}

export function mainNav(page: Page) {
  return page.getByRole("navigation", { name: "Main" });
}

/** Names in the first column of the access check table. */
export async function visibleGoalOwners(page: Page): Promise<string[]> {
  await page.goto("/dev/access");
  // allInnerTexts() does not wait, so wait for the access data to render first.
  await expect(page.getByTestId("goals-scope")).toBeVisible();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  const cells = page
    .getByRole("table")
    .getByRole("row")
    .locator("td:first-child");
  return (await cells.allInnerTexts()).map((text) => text.trim()).sort();
}

// WCAG 2.1 AA (BRD; CLAUDE.md section 11), checked by axe on every main screen.
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

export async function expectNoViolations(page: Page, label: string) {
  // Let the page settle: half-faded text fails the contrast check. A page
  // still streaming in shows skeleton rows, and what replaces them fades in
  // after, so wait for the skeletons to go and then for every animation that
  // ends (the aurora never does). Never more than 4 seconds in all.
  await page.evaluate(async () => {
    const deadline = Date.now() + 4000;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const moving = () =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" || a.pending)
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    while (Date.now() < deadline) {
      const busy = moving();
      // The route's loading rows can stay in the page, hidden, once it lands.
      const loading = [
        ...document.querySelectorAll('[data-slot="skeleton"]'),
      ].some((el) => el.checkVisibility());
      if (busy.length === 0 && !loading) {
        await pause(150);
        if (moving().length === 0) return;
        continue;
      }
      // Always hand the page a turn: with nothing animating, waiting on the
      // animations alone would spin and starve the page that is loading.
      await Promise.race([
        busy.length > 0
          ? Promise.all(busy.map((a) => a.finished.catch(() => undefined)))
          : pause(100),
        pause(250),
      ]);
    }
  });
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

// Goals data in the browser tests: each test works in its own plan year from
// 2030 on, which the global setup clears before every run (global-setup.ts).

// Slots 1 to 30: desktop takes 2031 to 2060, the phone run 2061 to 2090.
// Slots 31 to 35 take 2091 to 2100, desktop and phone side by side (the API
// takes plan years up to 2100). Never move an existing slot's years: a KPI
// that feedback points to is never cleared (append-only), so a test moved
// onto an old year would meet it.
export function yearFor(testInfo: TestInfo, slot: number): number {
  const phone = testInfo.project.name === "phone";
  if (slot <= 30) return 2030 + (phone ? 30 : 0) + slot;
  return 2091 + (slot - 31) * 2 + (phone ? 1 : 0);
}

/** The backend's Python, as the global setup finds it (E2E_PYTHON first). */
export function backendPython(): string {
  const backend = path.resolve(__dirname, "..", "..", "backend");
  const candidates = [
    process.env.E2E_PYTHON,
    path.join(backend, ".venv", "Scripts", "python.exe"),
    path.join(backend, ".venv", "bin", "python"),
  ].filter((p): p is string => Boolean(p));
  return (
    candidates.find((p) => !p.includes(path.sep) || existsSync(p)) ?? "python"
  );
}

/** Start a scorecard from the Scorecards screen; ends on the scorecard. */
export async function startScorecard(
  page: Page,
  year: number,
  choice: string,
  name: string,
) {
  await page.goto(`/scorecards?year=${year}`);
  const start = page.getByRole("form", {
    name: `Start a scorecard for ${year}`,
  });
  await start.getByRole("radio", { name: choice }).check();
  await start.getByLabel("Name").fill(name);
  await start.getByRole("button", { name: "Start scorecard" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

export async function addLine(page: Page, measure: string, weight: string) {
  await page.getByRole("button", { name: "Add a line" }).click();
  const form = page.getByRole("form", { name: "Add a line" });
  await form.getByLabel("Measure", { exact: true }).fill(measure);
  await form.getByLabel("Weight (%)", { exact: true }).fill(weight);
  await form.getByRole("button", { name: "Add line" }).click();
  await expect(form.getByTestId("form-status")).toContainText("Added.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

export async function publishedScorecard(page: Page, year: number) {
  await startScorecard(page, year, "JazzWorld", `JazzWorld ${year}`);
  await addLine(page, "Service revenue", "60");
  await addLine(page, "Merchant growth", "40");
  await page.getByRole("button", { name: "Publish scorecard" }).click();
  await expect(page.getByTestId("publish-result")).toContainText("Published.");
  // The lasting record, from the refreshed page, not only the message.
  await expect(page.getByText(/; published by /)).toBeVisible();
}

async function addMeasuredLine(page: Page, measure: string, weight: string) {
  await page.getByRole("button", { name: "Add a line" }).click();
  const form = page.getByRole("form", { name: "Add a line" });
  await form.getByLabel("Measure", { exact: true }).fill(measure);
  await form.getByLabel("Weight (%)", { exact: true }).fill(weight);
  await form.getByLabel("Target value").fill("100");
  await form.getByLabel("Threshold (%)").fill("90");
  await form.getByLabel("Target (%)").fill("100");
  await form.getByLabel("Stretch (%)").fill("115");
  await form.getByRole("button", { name: "Add line" }).click();
  await expect(form.getByTestId("form-status")).toContainText("Added.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** The CEO publishes a JazzWorld scorecard whose lines have levels 90 / 100 / 115. */
export async function measuredScorecard(
  page: Page,
  year: number,
): Promise<string> {
  await signInAs(page, "Ayesha Rahman");
  await startScorecard(page, year, "JazzWorld", `JazzWorld ${year}`);
  await addMeasuredLine(page, "Service revenue", "60");
  await addMeasuredLine(page, "Merchant growth", "40");
  await page.getByRole("button", { name: "Publish scorecard" }).click();
  await expect(page.getByText(/; published by /)).toBeVisible();
  return new URL(page.url()).pathname;
}
