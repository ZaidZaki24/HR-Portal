import { expect, test } from "@playwright/test";

import {
  actAs,
  expectNoViolations,
  mainNav,
  signInAs,
  waitForHydration,
} from "./helpers";

// Plan R3-1B end to end: pay access and holds (F58, F69; A-174 to A-188).
// The CPO reads pay records and exports them with a reason; an HRBP sees
// their unit only; Compliance puts pay on hold and lifts it, Rewards sees the
// hold and the person does not. No plan year is used (holds and pay records
// belong to none), so this shares no slot. Holds are never deleted, so each
// run finds its own by a case reference stamped with the run. The salary-
// review window and release dates are left as the dev database has them:
// nothing here depends on them.

const CPO = "Bilal Siddiqui"; // P002
const REWARDS = "Sadia Javed"; // P032
const HRBP_JAZZCASH = "Rabia Anwar"; // P030
const COMPLIANCE = "Tahir Butt"; // P050
const HELD = "Hamza Iqbal"; // P014, JazzCash

test("the CPO reads pay and exports it with a reason; an HRBP sees their unit only @smoke", async ({
  page,
}) => {
  await signInAs(page, CPO);
  await expect(
    mainNav(page).getByRole("link", { name: "Pay", exact: true }),
  ).toBeVisible();
  await page.goto("/pay");
  const table = page.getByRole("table", { name: "Pay records" });
  await expect(table).toContainText("Ali Raza");
  await expect(table).toContainText("PKR 240,000");
  await expectNoViolations(page, "pay records");

  // One record: its segments, from the people source.
  await table.getByRole("link", { name: "Zain Abbas" }).click();
  const record = page.getByRole("region", { name: "Zain Abbas" });
  await expect(record).toContainText("JazzCash, L3");
  await expect(record).toContainText("Jazz Mobile (Consumer), L3");
  await expectNoViolations(page, "a pay record");

  // An export needs a reason, and the file is saved.
  const exporter = page.getByRole("form", { name: "Export pay records" });
  await waitForHydration(
    exporter.getByRole("button", { name: "Export to Excel" }),
  );
  await exporter.getByRole("button", { name: "Export to Excel" }).click();
  await expect(exporter.getByTestId("error-summary")).toBeVisible();
  await exporter
    .getByLabel("Why you are exporting")
    .fill("Board pack, e2e run");
  const download = page.waitForEvent("download");
  await exporter.getByRole("button", { name: "Export to Excel" }).click();
  expect((await download).suggestedFilename()).toMatch(
    /^Pay records .*\.xlsx$/,
  );

  // An HRBP: their unit's people, no export, no holds.
  await actAs(page, HRBP_JAZZCASH);
  await page.goto("/pay");
  const unit = page.getByRole("table", { name: "Pay records" });
  await expect(unit).toContainText("Ali Raza");
  await expect(unit).not.toContainText("Zain Abbas");
  await expect(
    page.getByRole("form", { name: "Export pay records" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Holds", exact: true }),
  ).toHaveCount(0);
  await page.goto("/pay?tab=people&person=P024");
  await expect(page.getByRole("status")).toContainText("not yours to see");
});

test("Compliance puts pay on hold and lifts it; Rewards sees it, the person does not", async ({
  page,
}) => {
  const caseRef = `E2E-${Date.now()}`;
  await signInAs(page, COMPLIANCE);
  await page.goto("/pay?tab=holds");
  await page.getByRole("searchbox", { name: "Find the person" }).fill("Hamza");
  await page.getByRole("button", { name: "Find" }).click();
  const raise = page.getByRole("form", { name: "Put pay on hold" });
  await waitForHydration(raise.getByRole("button", { name: "Put on hold" }));
  await raise.getByRole("radio", { name: "Disciplinary" }).check();
  await raise.getByRole("radio", { name: "Bonus and increment" }).check();
  await raise.getByLabel("Case reference").fill(caseRef);
  await raise.getByLabel("Reason").fill("Investigation open");
  await raise.getByRole("button", { name: "Put on hold" }).click();
  await expect(raise.getByTestId("form-status")).toContainText(
    `${HELD}'s pay is on hold`,
  );
  await expectNoViolations(page, "pay holds");

  // Rewards sees it, and cannot lift it.
  await actAs(page, REWARDS);
  await page.goto("/pay?tab=holds");
  const holds = page.getByRole("table", { name: "Pay holds" });
  await page.getByRole("searchbox", { name: "Search holds" }).fill(caseRef);
  await expect(holds).toContainText(HELD);
  await holds.getByRole("link", { name: HELD }).first().click();
  await expect(page.getByRole("region", { name: HELD })).toContainText(caseRef);
  await expect(page.getByRole("form", { name: "Lift the hold" })).toHaveCount(
    0,
  );

  // The person has no Holds tab, and the page says nothing of it.
  await actAs(page, HELD);
  await page.goto("/pay?tab=holds");
  await expect(page.getByRole("table", { name: "Pay holds" })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(caseRef);

  // Compliance lifts it, with a reason.
  await actAs(page, COMPLIANCE);
  await page.goto("/pay?tab=holds");
  await page.getByRole("searchbox", { name: "Search holds" }).fill(caseRef);
  await page
    .getByRole("table", { name: "Pay holds" })
    .getByRole("link", { name: HELD })
    .first()
    .click();
  const lift = page.getByRole("form", { name: "Lift the hold" });
  await waitForHydration(lift.getByRole("button", { name: "Lift the hold" }));
  await lift.getByLabel("Why it is lifted").fill("Case closed");
  await lift.getByRole("button", { name: "Lift the hold" }).click();
  await expect(page.getByRole("region", { name: HELD })).toContainText(
    "Lifted",
  );
});
