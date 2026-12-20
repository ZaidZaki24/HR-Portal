import { expect, test } from "@playwright/test";

import { actAs, expectNoViolations, waitForHydration } from "./helpers";
import {
  benchmarkInForce,
  REWARDS,
  SALARY_REVIEW_YEAR as YEAR,
  tryBonus,
} from "./salary-review-setup";

// Plan R3-4A end to end (F60 to F62; A-241 to A-245): with the pay gate open
// and a market benchmark in force, Rewards builds the merit matrix's options
// A, B and C; the CPO approves one; Finance sees the approved totals only;
// an employee has no Salary review tab. Plan R3-4C (A-264 to A-268): the
// Increment Agent compares the options beside them for the matrix's readers,
// says which option the CPO approved, and shows Finance nothing. The year and
// the benchmark: salary-review-setup.ts.

const CPO = "Bilal Siddiqui"; // P002
const FINANCE = "Asad Kazmi"; // P040
const EMPLOYEE = "Ali Raza"; // P012

test("Rewards builds the merit matrix, the CPO approves an option, Finance sees the totals", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "one run: see salary-review-setup.ts",
  );
  test.slow(); // a benchmark loaded and checked, two accessibility scans
  tryBonus(YEAR);
  await benchmarkInForce(page, testInfo);

  // Rewards: the gate is open; a final build makes options A, B and C.
  await actAs(page, REWARDS);
  await page.goto(`/pay?tab=salary-review&year=${YEAR}`);
  await expect(
    page.getByRole("navigation", { name: "Pay" }).getByRole("link", {
      name: "Salary review",
    }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Pay gate: open" }),
  ).toBeVisible();
  const form = page.getByRole("form", { name: "Build the merit matrix" });
  const final = form.getByRole("radio", { name: /^Final:/ });
  await waitForHydration(final);
  await final.check();
  await form.getByRole("button", { name: "Build the options" }).click();
  await expect(
    page.getByRole("heading", { name: /^Build \d+, final \(newest final\)$/ }),
  ).toBeVisible();
  for (const option of ["A", "B", "C"]) {
    await expect(
      page.getByRole("article", { name: `Option ${option}` }),
    ).toBeVisible();
  }
  const cells = page.getByTestId("salary-review-cells");
  await expect(cells).toContainText("Option A: cells");
  const agent = page.getByTestId("increment-agent");
  await expect(agent).toContainText(/Option A spends PKR [\d,.]+ of its PKR/);
  await expect(agent).toContainText("How they differ");
  await expect(agent).toContainText("Pay-equity flags");
  await expect(agent).not.toContainText(/recommend|choose option/i);
  await expectNoViolations(page, "salary review build");

  // Another option's cells; the CPO approves that option.
  await page.getByRole("link", { name: "Show option B's cells" }).click();
  await expect(cells).toContainText("Option B: cells");
  await actAs(page, CPO);
  await page.goto(`/pay?tab=salary-review&year=${YEAR}`);
  const optionB = page.getByRole("article", { name: "Option B" });
  const approve = optionB.getByRole("button", { name: "Approve option B" });
  await waitForHydration(approve);
  await optionB.getByLabel("Reason").fill("Wider spread for EE");
  await approve.click();
  await expect(optionB).toContainText("Approved, in force");
  const approved = page.getByTestId("salary-review-approved");
  await expect(approved).toContainText("Wider spread for EE");
  await expect(agent).toContainText(
    "The CPO approved option B of this build for JazzWorld, PKR.",
  );
  await expectNoViolations(page, "salary review approved");

  // Finance: the approved totals, no build and no reason.
  await actAs(page, FINANCE);
  await page.goto(`/pay?tab=salary-review&year=${YEAR}`);
  await expect(approved.getByRole("row")).toHaveCount(2);
  await expect(approved).toContainText(/B \(build \d+\)/);
  await expect(approved).not.toContainText("Wider spread for EE");
  await expect(page.getByRole("article", { name: "Option A" })).toHaveCount(0);
  await expect(agent).toHaveCount(0);

  // An employee has no Salary review tab.
  await actAs(page, EMPLOYEE);
  await page.goto("/pay");
  await expect(
    page.getByRole("link", { name: "Salary review", exact: true }),
  ).toHaveCount(0);
});
