import { execFileSync } from "node:child_process";

import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import {
  actAs,
  backendPython,
  expectNoViolations,
  mainNav,
  signInAs,
  yearFor,
} from "./helpers";

// Plan R3-1C end to end: reference files for pay (A-165 to A-173). Rewards
// loads the benchmark and a quarter's commission list from checked Excel
// files; a second Rewards person approves or rejects each; Finance loads the
// VEON Group scorecard. Benchmarks belong to no plan year, so every run's
// file is stamped to be its own; commission lists and the VEON scorecard use
// their own plan years (yearFor), which the global setup clears.

const REWARDS_MAKER = "Sadia Javed"; // P032, Head of Rewards
const REWARDS_CHECKER = "Waqas Ali"; // P033, Rewards Analyst
const FINANCE_MAKER = "Asad Kazmi"; // P040
const FINANCE_CHECKER = "Mehwish Saleem"; // P041
const GROUP_CFO = "Sana Qureshi"; // P003
const EMPLOYEE = "Zain Abbas"; // P024

// Fills a downloaded template's first sheet from row 2, with the backend's
// own openpyxl (T-16): the browser tests have no spreadsheet library.
const FILL = `
import json, sys
from openpyxl import load_workbook
book = load_workbook(sys.argv[1])
sheet = book[sys.argv[3]]
for number, values in enumerate(json.loads(sys.argv[4]), start=2):
    for column, value in enumerate(values, start=1):
        sheet.cell(row=number, column=column, value=value)
book.save(sys.argv[2])
`;

function filled(
  testInfo: TestInfo,
  blank: string,
  sheet: string,
  rows: unknown[][],
) {
  const out = testInfo.outputPath(`${sheet}.xlsx`);
  execFileSync(backendPython(), [
    "-I",
    "-c",
    FILL,
    blank,
    out,
    sheet,
    JSON.stringify(rows),
  ]);
  return out;
}

async function downloadTemplate(
  page: Page,
  testInfo: TestInfo,
  within: Page | Locator = page,
) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    within
      .getByRole("button", { name: "Download the template" })
      .first()
      .click(),
  ]);
  const blank = testInfo.outputPath("blank.xlsx");
  await download.saveAs(blank);
  return blank;
}

test("Rewards loads a benchmark, a second Rewards person approves it, and it is in force", async ({
  page,
}, testInfo) => {
  test.slow(); // two accessibility scans
  const stamp = `${testInfo.project.name}-${Date.now()}`;
  const survey = `Market survey ${stamp}`;
  await signInAs(page, REWARDS_MAKER);
  await mainNav(page).getByRole("link", { name: "Pay data" }).click();
  await expect(page.getByRole("heading", { name: "Pay data" })).toBeVisible();
  await expectNoViolations(page, "pay data");

  const panel = page.getByRole("region", { name: "Load a benchmark" });
  const blank = await downloadTemplate(page, testInfo, panel);
  const file = filled(testInfo, blank, "Benchmark", [
    ["SPEC-1", `Specialist ${stamp}`, "L3", "PKR", 2400000, 2900000, 3400000],
    ["SPEC-1", "Specialist", "L4", "PKR", 3800000, 4800000, 5600000],
  ]);
  const form = page.getByRole("form", { name: "Load a benchmark" });
  await form.getByLabel("Survey", { exact: true }).fill(survey);
  await form.getByLabel("Survey date").fill("2026-05-01");
  await form.getByLabel("Filled-in benchmark file").setInputFiles(file);
  await form.getByRole("button", { name: "Load benchmark" }).click();
  await expect(form.getByRole("status")).toContainText(
    "It is in force once a second Rewards person approves it.",
  );
  const row = page.getByRole("row").filter({ hasText: survey });
  await expect(row).toContainText("Waiting for a check");

  // The maker cannot check their own file; the other Rewards person does.
  await actAs(page, REWARDS_CHECKER);
  await page.goto("/pay-data");
  await page
    .getByRole("row")
    .filter({ hasText: survey })
    .getByRole("link")
    .click();
  await expect(page.getByTestId("upload-state")).toHaveText(
    "Waiting for a check",
  );
  await expect(page.getByRole("cell", { name: "PKR 2,900,000" })).toBeVisible();
  await expectNoViolations(page, "benchmark version");
  await page
    .getByRole("button", { name: /^Approve benchmark version/ })
    .click();
  // Once checked the page says so: the check panel goes, the state shows.
  await expect(page.getByTestId("upload-state")).toHaveText("In force");
  await expect(
    page.getByRole("definition").filter({ hasText: REWARDS_CHECKER }),
  ).toBeVisible();
});

test("Rewards loads a quarter's commission list and the checker rejects it with a reason", async ({
  page,
}, testInfo) => {
  // Every slot is taken: this shares forecast.spec.ts's year, whose
  // scorecards never meet a commission list.
  const year = yearFor(testInfo, 33);
  await signInAs(page, REWARDS_MAKER);
  await page.goto(`/pay-data?year=${year}`);
  const panel = page.getByRole("region", {
    name: `Load a commission list for ${year}`,
  });
  const blank = await downloadTemplate(page, testInfo, panel);
  const file = filled(testInfo, blank, "Commission", [
    ["P022", "Muhammad Abdul Rehman Khan Niazi-Durrani", "Retail sales"],
    ["P023", "Ayesha Noor", "Retail sales"],
  ]);
  const form = page.getByRole("form", { name: "Load a commission list" });
  await form.getByRole("radio", { name: "Q1" }).check();
  await form.getByLabel("Filled-in commission list").setInputFiles(file);
  await form.getByRole("button", { name: "Load list" }).click();
  await expect(form.getByRole("status")).toContainText(
    `Loaded the Q1 ${year} list of 2 people.`,
  );

  await actAs(page, REWARDS_CHECKER);
  await page.goto(`/pay-data?year=${year}`);
  await page
    .getByRole("link", { name: `Q1 ${year}` })
    .first()
    .click();
  await expect(page.getByRole("cell", { name: /Ayesha Noor/ })).toBeVisible();
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  const reject = page.getByRole("form", { name: /^Reject the Q1/ });
  await reject
    .getByLabel("Why it is rejected")
    .fill("Missing the March joiners");
  await reject.getByRole("button", { name: "Reject file" }).click();
  await expect(page.getByTestId("upload-state")).toHaveText("Rejected");
  await expect(page.getByText("Missing the March joiners")).toBeVisible();
});

test("an employee has no Pay data", async ({ page }) => {
  await signInAs(page, EMPLOYEE);
  await expect(
    mainNav(page).getByRole("link", { name: "Pay data" }),
  ).toHaveCount(0);
  await page.goto("/pay-data");
  await expect(
    page.getByRole("heading", { name: "Not part of your role" }),
  ).toBeVisible();
});

test("Finance loads the VEON Group scorecard and only the scorecard roles see it", async ({
  page,
}, testInfo) => {
  // Shares reward-rules.spec.ts's source year, which reads only its rules.
  const year = yearFor(testInfo, 34);
  await signInAs(page, FINANCE_MAKER);
  await page.goto(`/scorecards?year=${year}`);
  const panel = page.getByRole("region", {
    name: `VEON Group scorecard ${year}`,
  });
  const blank = await downloadTemplate(page, testInfo, panel);
  const file = filled(testInfo, blank, "VEON Group scorecard", [
    [
      1,
      "Financial",
      "Group EBITDA",
      "USD m",
      60,
      "higher",
      1000,
      90,
      100,
      115,
      1030,
    ],
    [2, "Customer", "Group churn", "%", 40, "lower", 2, 90, 100, 115, null],
  ]);
  const form = page.getByRole("form", {
    name: "Load the VEON Group scorecard",
  });
  await form.getByLabel("Filled-in VEON Group scorecard").setInputFiles(file);
  await form.getByRole("button", { name: "Load scorecard" }).click();
  // With a year result in it, its lines now stay: the panel says what loaded.
  await expect(page.getByTestId("veon-loaded")).toHaveText(
    `Loaded VEON Group ${year}: 2 lines. 1 year result waits for a second Finance person.`,
  );
  await expect(
    page.getByRole("link", { name: "Open the scorecard" }),
  ).toBeVisible();

  // The Group CFO, measured on it, sees it; an employee does not.
  await actAs(page, GROUP_CFO);
  await page.goto(`/scorecards?year=${year}`);
  await expect(
    page.getByRole("link", { name: `VEON Group ${year}` }),
  ).toBeVisible();
  await actAs(page, EMPLOYEE);
  await page.goto(`/scorecards?year=${year}`);
  await expect(page.getByText(`VEON Group ${year}`)).toHaveCount(0);

  // A second Finance person approves its year result, as for any scorecard.
  await actAs(page, FINANCE_CHECKER);
  await page.goto(`/scorecards?year=${year}`);
  await page.getByRole("link", { name: `VEON Group ${year}` }).click();
  const waiting = page.getByTestId("waiting-results");
  await waiting.getByRole("button", { name: /^Approve Group EBITDA/ }).click();
  await expect(waiting.getByRole("status")).toContainText("Approved 1 result");
});

test("Alex tells Rewards whether the benchmark is in force, never a figure", async ({
  page,
}) => {
  await signInAs(page, REWARDS_MAKER);
  await page.getByRole("button", { name: "Talk to the portal" }).click();
  const dock = page.getByRole("region", { name: "Voice assistant" });
  await expect(dock.getByText(/^Hi /)).toBeVisible();
  await dock
    .getByLabel("Ask the assistant")
    .fill("Is the benchmark up to date?");
  await dock.getByRole("button", { name: "Send" }).click();
  await expect(
    dock.getByRole("listitem").filter({
      hasText: /benchmark (version \d+ is in force|is in force yet)/i,
    }),
  ).toBeVisible();
  await expect(dock.getByText(/PKR/)).toHaveCount(0);
  await expect(page).toHaveURL(/\/pay-data$/);
});
