import { execFileSync } from "node:child_process";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  actAs,
  backendPython,
  expectNoViolations,
  mainNav,
  signInAs,
  waitForHydration,
  yearFor,
} from "./helpers";

// Plan R3-1A end to end (F53; R-03, A-155 to A-164): Rewards starts a plan
// year from another year's rules, fills in what the BRD leaves open, and
// records the three approvals; the CPO approves the year, which freezes its
// rules; the People Committee reads it; Rewards reopens it, and the
// approvals are needed again. An employee has no Reward rules at all.

const BACKEND = path.resolve(__dirname, "../../backend");
const REWARDS = "Sadia Javed"; // P032
const CPO = "Bilal Siddiqui"; // P002
const PEOPLE_COMMITTEE = "Shazia Karim"; // P060
const EMPLOYEE = "Zain Abbas"; // P024

function loadPlanYear(year: number) {
  // The BRD's 2025 rules as a draft year to copy from (A-159).
  execFileSync(
    backendPython(),
    ["-m", "app.platform.stand_in", "load-plan-year", String(year)],
    { cwd: BACKEND, stdio: "inherit" },
  );
}

async function openRule(page: Page, name: string) {
  await page.getByRole("link", { name }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await waitForHydration(
    sheet.getByRole("button", { name: "Save new version" }),
  );
  return sheet;
}

async function saveRule(page: Page, reason: string, version: number) {
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Reason").fill(reason);
  await sheet.getByRole("button", { name: "Save new version" }).click();
  // The editor starts again from the new version in force.
  await expect(sheet).toContainText(`version ${version} in force`);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function recordApproval(
  page: Page,
  item: string,
  body: string,
  ref: string,
) {
  const form = page.getByRole("form", { name: "Record an approval" });
  await waitForHydration(form.getByRole("button", { name: "Record approval" }));
  await form.getByRole("radio", { name: item, exact: true }).check();
  await form.getByRole("radio", { name: body, exact: true }).check();
  await form.getByLabel("Reference").fill(ref);
  await form.getByLabel("Approved on").fill("2026-01-15");
  await form.getByRole("button", { name: "Record approval" }).click();
  await expect(form.getByTestId("form-status")).toContainText(
    "Approval recorded.",
  );
}

test("Rewards sets a plan year's rules, the CPO approves it and Rewards reopens it", async ({
  page,
}, testInfo) => {
  const source = yearFor(testInfo, 34);
  const year = yearFor(testInfo, 35);
  loadPlanYear(source);

  // Rewards starts the year from the source year's rules.
  await signInAs(page, REWARDS);
  await expect(
    mainNav(page).getByRole("link", { name: "Reward rules" }),
  ).toBeVisible();
  await page.goto("/reward-rules");
  const start = page.getByRole("form", { name: "Start a plan year" });
  await waitForHydration(
    start.getByRole("button", { name: "Start plan year" }),
  );
  await start.getByLabel("Plan year").fill(String(year));
  await start.getByLabel("Copy the rules of").selectOption(String(source));
  await start.getByRole("button", { name: "Start plan year" }).click();
  await expect(page).toHaveURL(new RegExp(`/reward-rules/${year}$`));
  await expect(
    page.getByRole("heading", { name: `Plan year ${year}` }),
  ).toBeVisible();
  await expect(page.getByTestId("plan-year-status")).toHaveText("Draft");
  const blockers = page.getByTestId("blockers");
  await expect(blockers).toContainText("compa-ratio");
  await expect(blockers).toContainText("salary-review budget");
  await expect(page.getByTestId("rule-sti_tiers")).toContainText("9.6");
  await expectNoViolations(page, "plan year in draft");

  // What the BRD leaves open: the compa-ratio reference and the ASR budget.
  let sheet = await openRule(page, "Change merit matrix design");
  await sheet.getByLabel("Compa-ratio against").selectOption("market_median");
  await saveRule(page, "Rewards chose the market median (X-18).", 2);
  await expect(page.getByTestId("rule-matrix_design")).toContainText(
    "Market median",
  );

  sheet = await openRule(page, "Change budgets");
  await expectNoViolations(page, "rule editor");
  await sheet.getByLabel("Budgets, row 2: Entity").fill("JAZZWORLD");
  await sheet.getByLabel("Budgets, row 2: Budget").selectOption("ASR");
  await sheet.getByLabel("Budgets, row 2: Currency").selectOption("PKR");
  await sheet
    .getByLabel("Budgets, row 2: Amount (paisa or cents)")
    .fill("50000000000");
  await saveRule(page, "The 2026 salary-review budget.", 2);
  await expect(page.getByTestId("rule-budgets")).toContainText(
    "PKR 500,000,000",
  );

  // The day the increases start has no default (A-243, IN-05).
  sheet = await openRule(page, "Change who is in the salary review");
  await sheet
    .getByLabel("Increases start in (month of the next year)")
    .fill("1");
  // The first "Day of that month" is the start's; the second the cut-off's.
  await sheet.getByLabel("Day of that month").first().fill("1");
  await saveRule(page, "Increases start on 1 January.", 2);

  // A sum that is off is refused beside its row.
  sheet = await openRule(page, "Change bonus mix");
  await sheet
    .getByLabel("Mixes, row 1: Parts (e.g. SBU 75, JW 25)")
    .fill("SBU 75, JW 20");
  await sheet.getByLabel("Reason").fill("Try");
  await sheet.getByRole("button", { name: "Save new version" }).click();
  await expect(sheet.getByTestId("error-summary")).toContainText("100%");
  await page.keyboard.press("Escape");

  // The three approvals (R-03).
  await recordApproval(
    page,
    "Bonus framework",
    "People Committee",
    "PC minutes 2026-01",
  );
  await recordApproval(page, "Scorecards", "CFO", "CFO memo 12");
  await recordApproval(page, "Salary-review budget", "CPO", "CPO note 3");
  await expect(page.getByTestId("year-actions")).toContainText(
    "Every rule is set and the three approvals are recorded.",
  );

  // The CPO approves; the rules are frozen.
  await actAs(page, CPO);
  await page.goto(`/reward-rules/${year}`);
  const actions = page.getByTestId("year-actions");
  await waitForHydration(
    actions.getByRole("button", { name: "Approve", exact: true }),
  );
  await actions.getByRole("button", { name: "Approve", exact: true }).click();
  await actions
    .getByRole("button", { name: `Approve plan year ${year}` })
    .click();
  await expect(page.getByTestId("plan-year-status")).toHaveText("Approved");
  await expect(page.getByRole("link", { name: "Change budgets" })).toHaveCount(
    0,
  );
  await expect(page.getByTestId("pay-gate")).toContainText(
    "Plan year approved: passed",
  );
  await expect(page.getByTestId("pay-gate")).toContainText(
    "Ratings locked: not yet",
  );

  // Plan R3-1B (A-179): the CPO sets the year's pay release date, with a
  // reason; it lies in the plan year, after today, so nobody's pay opens.
  const release = page.getByRole("form", { name: "Set a release date" });
  await waitForHydration(
    release.getByRole("button", { name: "Save the date" }),
  );
  await release.getByRole("radio", { name: "Pay", exact: true }).check();
  await release.getByLabel("Release date").fill(`${year}-03-15`);
  await release.getByLabel("Reason").fill("Letters go out after calibration.");
  await release.getByRole("button", { name: "Save the date" }).click();
  await expect(page.getByTestId("release-dates")).toContainText(
    `15 Mar ${year}`,
  );
  await expect(page.getByTestId("release-dates")).toContainText("Not set");

  // The People Committee reads, and may do nothing.
  await actAs(page, PEOPLE_COMMITTEE);
  await page.goto(`/reward-rules/${year}`);
  await expect(page.getByTestId("rule-sti_mix")).toContainText(
    "VEON Group 30%",
  );
  await expect(page.getByRole("button", { name: "Reopen" })).toHaveCount(0);
  // Everyone reads the release dates; only the CPO sets them.
  await expect(page.getByTestId("release-dates")).toContainText(
    `15 Mar ${year}`,
  );
  await expect(
    page.getByRole("form", { name: "Set a release date" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Versions budgets" }),
  ).toBeVisible();

  // Rewards reopens it with a reason; the approvals are needed again (A-156).
  await actAs(page, REWARDS);
  await page.goto(`/reward-rules/${year}`);
  const reopen = page.getByRole("form", { name: `Reopen plan year ${year}` });
  await waitForHydration(reopen.getByRole("button", { name: "Reopen" }));
  await reopen.getByLabel("Why reopen it").fill("The ASR budget moved.");
  await reopen.getByRole("button", { name: "Reopen" }).click();
  await expect(page.getByTestId("plan-year-status")).toHaveText("Draft");
  await expect(page.getByTestId("approval-bonus_framework")).toContainText(
    "Not recorded",
  );

  // An employee has no Reward rules.
  await actAs(page, EMPLOYEE);
  await expect(
    mainNav(page).getByRole("link", { name: "Reward rules" }),
  ).toHaveCount(0);
  await page.goto(`/reward-rules/${year}`);
  await expect(
    page.getByRole("heading", { name: "Not part of your role" }),
  ).toBeVisible();
});
