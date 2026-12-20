import { expect, test } from "@playwright/test";

import {
  actAs,
  expectNoViolations,
  signInAs,
  waitForHydration,
} from "./helpers";
import {
  REWARDS,
  SALARY_REVIEW_YEAR as YEAR,
  tryBonus,
} from "./salary-review-setup";

// Plan R3-5C end to end (F71; A-298 to A-306): with the year's ratings and
// scorecards locked, Rewards makes a People Committee pack saying what it is
// for, opens it and downloads it with a reason; the CPO makes a Board pack;
// a People Committee member reads the People Committee's packs only; Finance
// and an employee see no Committee packs tab. The year: salary-review-setup.ts
// (2030, desktop only); a pack changes nothing the later specs read.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";
const CPO_REF = "P002";
const PEOPLE_COMMITTEE = "Shazia Karim"; // P060
const FINANCE = "Asad Kazmi"; // P040
const EMPLOYEE = "Zain Abbas"; // P024

test("Rewards makes a pack and downloads it; the People Committee reads its own; Finance sees none", async ({
  page,
  request,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "one run: see salary-review-setup.ts",
  );
  test.slow(); // a pack made, opened and downloaded; four people; two scans
  tryBonus(YEAR);
  const run = Date.now();
  const purpose = `People Committee papers, e2e ${run}`;
  const boardPurpose = `Board papers, e2e ${run}`;

  // Rewards: an empty form is refused in the browser, then a pack is made.
  await signInAs(page, REWARDS);
  await page.goto(`/pay?tab=packs&year=${YEAR}`);
  await expect(
    page.getByRole("link", { name: "Committee packs" }),
  ).toHaveAttribute("aria-current", "page");
  const form = page.getByRole("form", { name: "Make a committee pack" });
  const make = form.getByRole("button", { name: "Make the pack" });
  await waitForHydration(make);
  await make.click();
  await expect(form.getByTestId("error-summary")).toBeVisible();
  await form.getByLabel("People Committee").check();
  await form.getByLabel("What it is for").fill(purpose);
  await make.click();
  await expect(form.getByRole("status")).toContainText(
    /Made People Committee pack \d+\./,
  );
  const made = (await form.getByRole("status").textContent()) ?? "";
  const number = /pack (\d+)\./.exec(made)?.[1];
  expect(number).toBeTruthy();
  const title = `People Committee pack ${number}`;
  await expect(
    page.getByRole("row").filter({ hasText: purpose }),
  ).toContainText(title);

  // The pack: who made it and why, each section with its status in words.
  await page.getByRole("link", { name: "Open the pack" }).click();
  const panel = page.getByTestId("pack-panel");
  await expect(
    panel.getByRole("heading", { name: `${title}, plan year ${YEAR}` }),
  ).toBeVisible();
  await expect(panel).toContainText(purpose);
  await expect(panel.getByTestId("section-status")).toHaveCount(6);
  const ratings = panel.getByTestId("pack-section-ratings");
  await expect(ratings.getByTestId("section-status")).toHaveText("Final");
  await ratings.locator("summary").click();
  await expect(
    ratings.getByRole("table", {
      name: "Ratings against the agreed curve, overall and by unit",
    }),
  ).toContainText("Everyone rated");
  await panel.getByTestId("pack-section-cycle").locator("summary").click();
  await expect(panel.getByTestId("pack-section-cycle")).toContainText(
    "In scope (with a manager)",
  );
  await expectNoViolations(page, "a committee pack");

  // The download asks its reason, then the browser saves the workbook.
  const download = panel.getByRole("form", { name: "Download the pack" });
  const save = download.getByRole("button", { name: "Download as Excel" });
  await waitForHydration(save);
  await save.click();
  await expect(download.getByTestId("error-summary")).toBeVisible();
  await download
    .getByLabel("Why you are downloading")
    .fill("For the People Committee's meeting, e2e run");
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    save.click(),
  ]);
  expect(file.suggestedFilename()).toBe(
    `People Committee pack ${YEAR} no ${number}.xlsx`,
  );
  await expect(panel.getByTestId("pack-saved")).toContainText("Saved");

  // The CPO makes a Board pack (the form is tested above).
  const board = await request.post(`${API}/pay/packs/${YEAR}`, {
    headers: {
      "X-Dev-Person": CPO_REF,
      "Idempotency-Key": crypto.randomUUID(),
    },
    data: { committee: "board", purpose: boardPurpose },
  });
  expect(board.status(), await board.text()).toBe(201);

  // A People Committee member reads the People Committee's packs only, and
  // makes none.
  await actAs(page, PEOPLE_COMMITTEE);
  await page.goto(`/pay?tab=packs&year=${YEAR}`);
  await expect(
    page.getByRole("row").filter({ hasText: purpose }),
  ).toContainText(title);
  await expect(
    page.getByRole("row").filter({ hasText: boardPurpose }),
  ).toHaveCount(0);
  await expect(page.getByTestId("make-pack")).toHaveCount(0);
  await expectNoViolations(page, "the committee packs");

  // Finance and an employee: no Committee packs tab, and the API says none.
  for (const person of [FINANCE, EMPLOYEE]) {
    await actAs(page, person);
    await page.goto(`/pay?tab=packs&year=${YEAR}`);
    await expect(
      page.getByRole("heading", { name: "Pay", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Committee packs" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("pack-panel")).toHaveCount(0);
  }
  const finance = await request.get(`${API}/pay/packs/${YEAR}`, {
    headers: { "X-Dev-Person": "P040" },
  });
  expect(finance.status()).toBe(404);
});
