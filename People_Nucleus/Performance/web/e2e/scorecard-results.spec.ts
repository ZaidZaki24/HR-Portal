import { execFileSync } from "node:child_process";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

import {
  actAs,
  backendPython,
  expectNoViolations,
  measuredScorecard,
  yearFor,
} from "./helpers";

// Plan R2-3A end to end: scorecard results (plain BRD section 7; A-118 to
// A-127). Finance loads the checked Excel template or types one number; a
// second Finance person checks it; only then does anyone else see it, and
// the line's credit and the score follow. Each test works in its own plan
// year (yearFor), which the global setup clears before every run.

const FINANCE_MAKER = "Asad Kazmi"; // P040
const FINANCE_CHECKER = "Mehwish Saleem"; // P041

// Fills rows of a downloaded template, with the backend's own openpyxl
// (T-16): the browser tests have no spreadsheet library of their own.
const FILL = `
import json, sys
from openpyxl import load_workbook
book = load_workbook(sys.argv[1])
sheet = book["Results"]
for number, values in enumerate(json.loads(sys.argv[3]), start=2):
    for column, value in enumerate(values, start=1):
        sheet.cell(row=number, column=column, value=value)
book.save(sys.argv[2])
`;

function filled(
  testInfo: TestInfo,
  blank: string,
  name: string,
  rows: unknown[][],
) {
  const out = testInfo.outputPath(name);
  execFileSync(backendPython(), [
    "-I",
    "-c",
    FILL,
    blank,
    out,
    JSON.stringify(rows),
  ]);
  return out;
}

async function downloadTemplate(page: Page, testInfo: TestInfo) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download the template" }).click(),
  ]);
  const blank = testInfo.outputPath("template.xlsx");
  await download.saveAs(blank);
  return blank;
}

async function upload(page: Page, file: string) {
  const form = page.getByRole("form", { name: "Load results from Excel" });
  await form.getByLabel("Filled-in template").setInputFiles(file);
  await form.getByRole("button", { name: "Load results" }).click();
  return form;
}

test("Finance loads the template, a second Finance person approves, and everyone sees the score", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 31);
  const path = await measuredScorecard(page, year);

  // Finance downloads the template and loads it back filled in.
  await actAs(page, FINANCE_MAKER);
  await page.goto(path);
  const blank = await downloadTemplate(page, testInfo);
  const file = filled(testInfo, blank, "full year.xlsx", [
    [
      1,
      "Service revenue",
      "",
      `${year}-01-01`,
      `${year}-12-31`,
      "ytd",
      95,
      "closed",
    ],
    [
      2,
      "Merchant growth",
      "",
      `${year}-01-01`,
      `${year}-12-31`,
      "ytd",
      108,
      "closed",
    ],
  ]);
  const form = await upload(page, file);
  await expect(form.getByTestId("form-status")).toHaveText(
    "Loaded 2 results from full year.xlsx. Each counts once a second Finance person approves it.",
  );
  // Never the maker's to check (maker-checker).
  await expect(
    page.getByText("2 more wait for another Finance person: you entered them."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await expectNoViolations(page, "results, Finance maker");

  // A second Finance person approves both at once.
  await actAs(page, FINANCE_CHECKER);
  await page.goto(path);
  const waiting = page.getByTestId("waiting-results");
  await expect(
    waiting.getByRole("heading", { name: "Waiting for your check (2)" }),
  ).toBeVisible();
  await expectNoViolations(page, "results, Finance checker");
  await waiting.getByRole("button", { name: "Approve all 2" }).click();
  await expect(page.getByTestId("scorecard-score")).toContainText("98.67%");

  // An employee sees where JazzWorld stands, and each line's credit:
  // 60% × 80 + 40% × 126.67 (section 7's slider).
  await actAs(page, "Ali Raza");
  await page.goto(`/scorecards?year=${year}`);
  const card = page.getByTestId("summary-card").first();
  await expect(card).toContainText(`JazzWorld ${year}`);
  await expect(card).toContainText("98.67%");
  await expectNoViolations(page, "scorecards with the summary");
  await card.getByRole("link", { name: `JazzWorld ${year}` }).click();
  await expect(page.getByTestId("scorecard-score")).toContainText("98.67%");
  await expect(page.getByRole("cell", { name: "126.67%" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "80%" })).toBeVisible();
  await expect(page.getByText("Load results from Excel")).toHaveCount(0);
  await expectNoViolations(page, "scorecard with results, employee");
});

test("a wrong file names each problem, and an unchecked number reaches Finance only", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 19);
  const path = await measuredScorecard(page, year);

  // A wrong row refuses the whole file, naming its row and column.
  await actAs(page, FINANCE_MAKER);
  await page.goto(path);
  const blank = await downloadTemplate(page, testInfo);
  const wrong = filled(testInfo, blank, "wrong.xlsx", [
    [
      1,
      "Service revenue",
      "",
      `${year}-01-01`,
      "next week",
      "ytd",
      "lots",
      "closed",
    ],
  ]);
  const form = await upload(page, wrong);
  const summary = form.getByTestId("error-summary");
  await expect(summary).toBeFocused();
  await expect(summary).toContainText(
    "2 problems in the file; nothing was loaded.",
  );
  await expect(summary).toContainText("Row 2, Period end: enter a date.");
  await expect(summary).toContainText("Row 2, Value: enter a number.");
  await expectNoViolations(page, "template with errors");

  // One number typed on screen (A-127): it waits for a check.
  await page.getByRole("button", { name: "Service revenue" }).click();
  const entry = page.getByRole("form", {
    name: "Add a result for Service revenue",
  });
  await entry.getByLabel("Period end").fill(`${year}-06-30`);
  await entry.getByLabel("Value").fill("48.5");
  await entry.getByRole("button", { name: "Add result" }).click();
  await expect(entry.getByTestId("form-status")).toContainText("Entered.");
  await expect(
    page.getByRole("dialog").getByText("Waiting for check"),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Nobody outside Finance sees it (A-119).
  await actAs(page, "Ali Raza");
  await page.goto(path);
  await expect(page.getByText("None yet")).toHaveCount(2);
  await expect(page.getByText("48.5")).toHaveCount(0);

  // The second Finance person rejects it, with a reason.
  await actAs(page, FINANCE_CHECKER);
  await page.goto(path);
  const waiting = page.getByTestId("waiting-results");
  await waiting
    .getByRole("button", { name: /^Reject Service revenue/ })
    .click();
  const reject = page.getByRole("form", { name: "Reject Service revenue" });
  await reject
    .getByLabel("Why it is rejected")
    .fill("This is the budget, not the actual.");
  await reject.getByRole("button", { name: "Reject result" }).click();
  await expect(reject.getByTestId("form-status")).toContainText("Rejected.");

  // The maker sees why; it never counts.
  await actAs(page, FINANCE_MAKER);
  await page.goto(path);
  await page.getByRole("button", { name: "Service revenue" }).click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByText("Rejected", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("Reason: This is the budget, not the actual."),
  ).toBeVisible();
  await expect(panel.getByText("No result yet")).toBeVisible();
  await expectNoViolations(page, "line panel with a rejected result");
});
