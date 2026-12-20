import { expect, test, type Page } from "@playwright/test";

import {
  actAs,
  expectNoViolations,
  measuredScorecard,
  yearFor,
} from "./helpers";

// Plan R2-3B end to end: the Group CFO's year-end lock and a restatement
// (plain BRD sections 4 and 7; A-128 to A-136). Finance enters the year's
// closed numbers and a second Finance person approves them; the Group CFO
// locks; the lines freeze; Finance restates one result and the Group CFO
// approves it, which makes version 2 of the score with the original kept.

const FINANCE_MAKER = "Asad Kazmi"; // P040
const GROUP_CFO = "Sana Qureshi"; // P003

async function enterYear(
  page: Page,
  year: number,
  line: string,
  value: string,
) {
  await page.getByRole("button", { name: line }).click();
  const entry = page.getByRole("form", { name: `Add a result for ${line}` });
  await entry.getByLabel("Period end").fill(`${year}-12-31`);
  await entry.getByLabel("Value").fill(value);
  await entry.getByRole("button", { name: "Add result" }).click();
  await expect(entry.getByTestId("form-status")).toContainText("Entered.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("the Group CFO locks the results, and a restatement makes a new version", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 32);
  const path = await measuredScorecard(page, year);

  // Finance enters the year's closed numbers.
  await actAs(page, FINANCE_MAKER);
  await page.goto(path);
  await enterYear(page, year, "Service revenue", "103");
  await enterYear(page, year, "Merchant growth", "95");

  // The Group CFO can't lock while they wait; a second Finance person (the
  // CFO is one) approves them, and the lock is offered.
  await actAs(page, GROUP_CFO);
  await page.goto(path);
  const lock = page.getByTestId("lock-results");
  // Waiting numbers don't count yet, so the lines lack them too (A-129).
  await expect(lock).toContainText(
    "Can't lock yet: 2 lines have no approved closed number for the year; 2 numbers wait for a check.",
  );
  await page
    .getByTestId("waiting-results")
    .getByRole("button", { name: "Approve all 2" })
    .click();
  // 60% × 110 + 40% × 80 (section 7's slider).
  await expect(page.getByTestId("scorecard-score")).toContainText("98%");
  await lock.getByRole("button", { name: "Lock results" }).click();
  await expect(lock).toContainText("There is no unlock.");
  await expectNoViolations(page, "lock confirmation");
  await lock.getByRole("button", { name: `Lock ${year} results` }).click();
  await expect(page.getByTestId("scorecard-score")).toContainText(`Locked`);
  await expect(page.getByTestId("scorecard-score")).toContainText("Version 1");
  await expect(page.getByText("Results locked").first()).toBeVisible();

  // The CEO can no longer change the lines (A-130).
  await actAs(page, "Ayesha Rahman");
  await page.goto(path);
  await expect(page.getByRole("button", { name: "Add a line" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Rename" })).toBeVisible();

  // Finance restates one result, with a reason.
  await actAs(page, FINANCE_MAKER);
  await page.goto(path);
  await page.getByRole("button", { name: "Service revenue" }).click();
  await expect(
    page.getByRole("form", { name: "Add a result for Service revenue" }),
  ).toHaveCount(0);
  const restate = page.getByRole("form", { name: "Restate Service revenue" });
  await restate.getByLabel("Restated value for the year").fill("101");
  await restate
    .getByLabel("Why it is restated")
    .fill("External audit adjustment");
  await restate.getByRole("button", { name: "Restate result" }).click();
  await expect(restate.getByTestId("form-status")).toContainText(
    "Restatement entered.",
  );
  await expectNoViolations(page, "line panel with a restatement");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Only the Group CFO approves it; the score then has a second version.
  await actAs(page, GROUP_CFO);
  await page.goto(path);
  const waiting = page.getByTestId("waiting-results");
  await expect(waiting).toContainText(
    "Why restated: External audit adjustment",
  );
  await waiting
    .getByRole("button", { name: /^Approve Service revenue/ })
    .click();
  // 60% × 103.33 + 40% × 80.
  await expect(page.getByTestId("scorecard-score")).toContainText("94%");
  await expect(page.getByTestId("scorecard-score")).toContainText("Version 2");

  // Everyone who sees the scorecard sees both versions.
  await actAs(page, "Ali Raza");
  await page.goto(path);
  const versions = page.getByTestId("score-versions");
  await expect(
    versions.getByRole("heading", { name: "Score versions (2)" }),
  ).toBeVisible();
  await expectNoViolations(page, "scorecard with score versions");
  await versions.getByRole("button", { name: "Version 2" }).click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("Final score 94%, was 98%");
  await expect(panel).toContainText("103 → 101");
  await expectNoViolations(page, "a score version's lines");
});
