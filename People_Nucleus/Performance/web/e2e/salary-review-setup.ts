import { execFileSync } from "node:child_process";
import path from "node:path";

import { expect, type Page, type TestInfo } from "@playwright/test";

import { actAs, backendPython, signInAs } from "./helpers";

// What the salary review's browser tests share (plans R3-4A and R3-4B).
//
// The year: the pay gate needs locked scorecards and ratings, which
// `try-bonus` writes, and every plan-year slot is taken. 2030 is the bonus
// journey's year (bonus.spec.ts), cleared by the global setup; the salary
// review changes nothing the bonus reads, so they share it, desktop only.

const BACKEND = path.resolve(__dirname, "../../backend");
export const SALARY_REVIEW_YEAR = 2030;
export const REWARDS = "Sadia Javed"; // P032
const REWARDS_CHECKER = "Waqas Ali"; // P033

// The made-up rates of the made-up pay records' jobs (backend:
// app/platform/stand_in/pay_data.py, RATES): P25, P50, P75.
const RATES: [string, string, string, number][] = [
  ["OPS-ASSOCIATE", "Operations associate", "L1", 1_200_000],
  ["OPS-OFFICER", "Operations officer", "L2", 1_800_000],
  ["SPECIALIST", "Specialist", "L3", 2_900_000],
  ["MANAGER", "Manager", "L4", 4_800_000],
  ["SENIOR-MANAGER", "Senior manager", "L5", 7_500_000],
];

// Fills a downloaded template's first sheet from row 2, with the backend's
// own openpyxl (T-16), as pay-data.spec.ts does.
export const FILL = `
import json, sys
from openpyxl import load_workbook
book = load_workbook(sys.argv[1])
sheet = book[sys.argv[3]]
for number, values in enumerate(json.loads(sys.argv[4]), start=2):
    for column, value in enumerate(values, start=1):
        sheet.cell(row=number, column=column, value=value)
book.save(sys.argv[2])
`;

/** The BRD's 2025 rules approved with a salary-review budget, the
 * scorecards and ratings locked (made up). */
export function tryBonus(year: number) {
  execFileSync(
    backendPython(),
    ["-m", "app.platform.stand_in", "try-bonus", String(year)],
    { cwd: BACKEND, stdio: "inherit" },
  );
}

/** Rewards loads the made-up benchmark and a second Rewards person approves it. */
export async function benchmarkInForce(page: Page, testInfo: TestInfo) {
  const survey = `Salary review survey ${Date.now()}`;
  await signInAs(page, REWARDS);
  await page.goto("/pay-data");
  const panel = page.getByRole("region", { name: "Load a benchmark" });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Download the template" }).click(),
  ]);
  const blank = testInfo.outputPath("blank.xlsx");
  await download.saveAs(blank);
  const file = testInfo.outputPath("Benchmark.xlsx");
  const rows = RATES.map(([code, title, grade, p50]) => [
    code,
    title,
    grade,
    "PKR",
    Math.round(p50 * 0.85),
    p50,
    Math.round(p50 * 1.2),
  ]);
  execFileSync(backendPython(), [
    "-I",
    "-c",
    FILL,
    blank,
    file,
    "Benchmark",
    JSON.stringify(rows),
  ]);
  const form = page.getByRole("form", { name: "Load a benchmark" });
  await form.getByLabel("Survey", { exact: true }).fill(survey);
  await form
    .getByLabel("Survey date")
    .fill(new Date().toISOString().slice(0, 10));
  await form.getByLabel("Filled-in benchmark file").setInputFiles(file);
  await form.getByRole("button", { name: "Load benchmark" }).click();
  await expect(form.getByRole("status")).toContainText(
    "It is in force once a second Rewards person approves it.",
  );
  await actAs(page, REWARDS_CHECKER);
  await page.goto("/pay-data");
  await page
    .getByRole("row")
    .filter({ hasText: survey })
    .getByRole("link")
    .click();
  await page
    .getByRole("button", { name: /^Approve benchmark version/ })
    .click();
  await expect(page.getByTestId("upload-state")).toHaveText("In force");
}
