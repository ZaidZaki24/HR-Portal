import { execFileSync } from "node:child_process";

import { expect, test, type APIRequestContext } from "@playwright/test";

import {
  actAs,
  backendPython,
  expectNoViolations,
  signInAs,
  waitForHydration,
} from "./helpers";
import {
  FILL,
  REWARDS,
  SALARY_REVIEW_YEAR as YEAR,
  tryBonus,
} from "./salary-review-setup";

// Plan R3-5A end to end (F68; A-270 to A-281): with the bonus approved by
// the People Committee, Rewards makes the bonus files; a second Rewards
// person checks and approves one and downloads it; the payroll return comes
// back with one amount differing, and Rewards explains the break; the CPO
// sees what keeps the year open and cannot close it yet; Finance reads the
// files' control totals only. The year: salary-review-setup.ts (2030,
// desktop only). The year is never closed here: the salary review's tests
// after this one still build in 2030.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";
const REWARDS_REF = "P032";
const CHECKER = "Waqas Ali"; // P033, a second Rewards person
const PEOPLE_COMMITTEE = "P060";
const CPO = "Bilal Siddiqui"; // P002
const FINANCE = "Asad Kazmi"; // P040
const FILE = "Bonus file 1 (PKR)";

function as(person: string) {
  return { "X-Dev-Person": person, "Idempotency-Key": crypto.randomUUID() };
}

/** The bonus run in force: bonus.spec.ts approves one in a full run; run
 * alone, Rewards takes a snapshot and runs final, and the People Committee
 * approves it (screens tested in bonus.spec.ts). */
async function bonusInForce(request: APIRequestContext) {
  const found = await request.get(`${API}/pay/bonus/${YEAR}/approval`, {
    headers: { "X-Dev-Person": REWARDS_REF },
  });
  expect(found.status(), await found.text()).toBe(200);
  if (((await found.json()) as { in_force: unknown }).in_force) return;
  const snapshot = await request.post(`${API}/pay/bonus/${YEAR}/snapshots`, {
    headers: as(REWARDS_REF),
  });
  expect(snapshot.status(), await snapshot.text()).toBe(201);
  const run = await request.post(`${API}/pay/bonus/${YEAR}/runs`, {
    headers: as(REWARDS_REF),
    data: { mode: "final" },
  });
  expect(run.status(), await run.text()).toBe(201);
  const { run_no } = (await run.json()) as { run_no: number };
  const decided = await request.post(
    `${API}/pay/bonus/${YEAR}/runs/${run_no}/decision`,
    {
      headers: as(PEOPLE_COMMITTEE),
      data: { decision: "approved", reason: "People Committee, e2e run" },
    },
  );
  expect(decided.status(), await decided.text()).toBe(201);
}

/** The file's lines, as Rewards reads them. */
async function linesOf(request: APIRequestContext, fileId: string) {
  const found = await request.get(
    `${API}/pay/payroll/${YEAR}/files/${fileId}`,
    {
      headers: { "X-Dev-Person": REWARDS_REF },
    },
  );
  expect(found.status(), await found.text()).toBe(200);
  return (
    (await found.json()) as {
      lines: { person: { person_ref: string }; amount_minor: number }[];
    }
  ).lines;
}

test("Rewards makes the bonus file, a second person checks it, the return's break is explained", async ({
  page,
  request,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "one run: see salary-review-setup.ts",
  );
  test.slow(); // a file made, checked, downloaded and reconciled; two scans
  tryBonus(YEAR);
  await bonusInForce(request);

  // Rewards: what the bonus owes, and the files made from it.
  await signInAs(page, REWARDS);
  await page.goto(`/pay?tab=payroll&year=${YEAR}`);
  const bonus = page.getByTestId("element-bonus");
  await expect(bonus).toContainText(/for \d+ (people|person)/);
  const make = bonus.getByRole("button", { name: "Make the bonus files" });
  await waitForHydration(make);
  await make.click();
  await bonus
    .getByRole("button", { name: "Make the files", exact: true })
    .click();
  const row = page.getByRole("row").filter({ hasText: FILE });
  await expect(row).toContainText("Waiting for its check");
  await expect(bonus).toContainText("Nobody is owed outside a file.");

  // The maker cannot check their own file.
  await row.getByRole("link", { name: FILE }).click();
  const panel = page.getByRole("region", { name: FILE });
  await expect(panel).toContainText("Waiting for its check");
  await expect(
    panel.getByRole("button", { name: "Approve the file" }),
  ).toHaveCount(0);
  const fileId = new URL(page.url()).searchParams.get("file");
  expect(fileId).toBeTruthy();

  // A second Rewards person approves it and downloads it.
  await actAs(page, CHECKER);
  await page.goto(`/pay?tab=payroll&year=${YEAR}&file=${fileId}`);
  const approve = panel.getByRole("button", { name: "Approve the file" });
  await waitForHydration(approve);
  await approve.click();
  await panel.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(panel).toContainText("Approved · No return yet");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Download the file" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(
    `Payroll ${YEAR} Bonus PKR file 1.xlsx`,
  );
  await expectNoViolations(page, "a payroll file");

  // The return comes back with one amount short by PKR 1.
  const loader = page.getByRole("form", { name: "Load the payroll return" });
  const [blank] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Download the return template" }).click(),
  ]);
  const template = testInfo.outputPath("Return template.xlsx");
  await blank.saveAs(template);
  const lines = await linesOf(request, fileId!);
  const rows = lines.map((line, index) => [
    line.person.person_ref,
    (line.amount_minor - (index === 0 ? 100 : 0)) / 100,
    "PKR",
    `${YEAR + 1}-03-31`,
  ]);
  const returned = testInfo.outputPath("Payroll return.xlsx");
  execFileSync(backendPython(), [
    "-I",
    "-c",
    FILL,
    template,
    returned,
    "Return",
    JSON.stringify(rows),
  ]);
  await loader.getByLabel("Payroll return").setInputFiles(returned);
  await loader.getByRole("button", { name: "Load the return" }).click();
  await expect(loader.getByRole("status")).toContainText(
    "Loaded. 1 break to explain.",
  );
  const gap = panel.getByTestId("payroll-break");
  await expect(gap).toHaveCount(1);
  await expect(gap).toContainText("Amount differs");

  // Rewards explains the break.
  const explain = gap.getByRole("form", { name: /^Explain the break for / });
  await waitForHydration(explain.getByRole("button", { name: "Explain" }));
  await explain.getByRole("button", { name: "Explain" }).click();
  await expect(explain.getByTestId("error-summary")).toBeVisible();
  await explain
    .getByLabel("Explanation")
    .fill("Rounded down by payroll; paid with March, e2e run");
  await explain.getByRole("button", { name: "Explain" }).click();
  await expect(gap).toContainText(`Explained by ${CHECKER}`);

  // The CPO sees what keeps the year open, and cannot close it yet.
  await actAs(page, CPO);
  await page.goto(`/pay?tab=payroll&year=${YEAR}`);
  await expect(page.getByTestId("year-blockers")).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Close plan year ${YEAR}` }),
  ).toHaveCount(0);
  await expectNoViolations(page, "the payroll");

  // Finance reads each file's control totals only.
  await actAs(page, FINANCE);
  await page.goto(`/pay?tab=payroll&year=${YEAR}`);
  await expect(page.getByRole("row").filter({ hasText: FILE })).toContainText(
    "Approved",
  );
  await expect(page.getByRole("link", { name: FILE })).toHaveCount(0);
  await expect(page.getByTestId("element-bonus")).toHaveCount(0);
});
