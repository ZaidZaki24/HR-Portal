import { expect, test } from "@playwright/test";

import {
  actAs,
  addLine,
  expectNoViolations,
  publishedScorecard,
  signInAs,
  startScorecard,
  waitForHydration,
  yearFor,
} from "./helpers";

// Plan 2A end to end: scorecards (R-04, DM-02, DM-03) and team KPIs (R-01,
// DM-04), through the browser, the web app, the backend and the database.
// Each test works in its own plan year from 2030 on, which the global setup
// clears before every run (e2e/global-setup.ts).

test("the CEO enters a scorecard, weighs it to 100% and publishes it @smoke", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 1);
  await signInAs(page, "Ayesha Rahman");
  await startScorecard(page, year, "JazzWorld", `JazzWorld ${year}`);
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();

  await addLine(page, "Service revenue", "60");
  await expect(page.getByTestId("weight-total")).toHaveText(
    "Line weights total 60% of 100%",
  );

  // The backend refuses to publish below 100% and says why.
  await page.getByRole("button", { name: "Publish scorecard" }).click();
  await expect(page.getByTestId("publish-result")).toHaveText(
    "Line weights total 60%; they must total 100% to publish.",
  );

  await addLine(page, "Merchant growth", "40");
  await page.getByRole("button", { name: "Publish scorecard" }).click();
  await expect(page.getByTestId("publish-result")).toContainText("Published.");
  await expect(page.getByText("Published", { exact: true })).toBeVisible();

  // An employee now sees it, read-only.
  await actAs(page, "Ali Raza");
  await page.goto(`/scorecards?year=${year}`);
  // The table's link; the summary card above links to it too (plan R2-3A).
  await page
    .getByRole("table")
    .getByRole("link", { name: `JazzWorld ${year}` })
    .click();
  await expect(page.getByRole("button", { name: "Add a line" })).toHaveCount(0);
  await page.getByRole("button", { name: "Service revenue" }).click();
  await expect(page.getByRole("dialog").getByText("60%")).toBeVisible();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Save line" }),
  ).toHaveCount(0);
});

test("a line form shows the backend's refusal beside the field", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 2);
  await signInAs(page, "Omar Farooq");
  await startScorecard(page, year, "JazzCash (SBU)", `JazzCash ${year}`);
  await page.getByRole("button", { name: "Add a line" }).click();
  const form = page.getByRole("form", { name: "Add a line" });
  await form.getByLabel("Measure", { exact: true }).fill("Active merchants");
  await form.getByLabel("Weight (%)", { exact: true }).fill("30");
  await form.getByLabel("Threshold (%)").fill("110");
  await form.getByLabel("Target (%)").fill("100");
  await form.getByRole("button", { name: "Add line" }).click();
  await expect(page.getByTestId("error-summary")).toBeFocused();
  await expect(
    form.getByText("Threshold must not be above target."),
  ).toHaveCount(2);
  await expectNoViolations(page, "line form with errors");
});

test("nobody else sees a draft", async ({ page }, testInfo) => {
  const year = yearFor(testInfo, 3);
  await signInAs(page, "Ayesha Rahman");
  await startScorecard(page, year, "JazzWorld", `JazzWorld ${year}`);
  const url = page.url();
  await actAs(page, "Ali Raza");
  await page.goto(`/scorecards?year=${year}`);
  await expect(page.getByText(`No scorecards for ${year} yet`)).toBeVisible();
  await page.goto(url);
  await expect(page.getByText(/could not be found|not found/i)).toBeVisible();
});

test("a line manager gives a team KPI to their line in one action", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 4);
  await signInAs(page, "Ayesha Rahman");
  await publishedScorecard(page, year);

  await actAs(page, "Fatima Zaidi");
  await page.goto(`/team?year=${year}`);
  await page.getByRole("link", { name: "New team KPI" }).click();
  const form = page.getByRole("form", { name: "New team KPI" });
  await form
    .getByLabel("Scorecard line it supports")
    .selectOption({ label: "Merchant growth" });
  await form
    .getByLabel("KPI", { exact: true })
    .fill("Active merchants in Lahore");
  await form.getByLabel("Target").fill("1200");
  await form.getByRole("button", { name: "Create team KPI" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Active merchants in Lahore" }),
  ).toBeVisible();
  await expectNoViolations(page, "team KPI with candidates");

  await page
    .getByRole("button", { name: /Tick everyone who does not have it \(2\)/ })
    .click();
  await expect(page.getByTestId("selected-count")).toHaveText(
    "2 people ticked.",
  );
  await page.getByLabel("Weight for each person (%)").fill("20");
  await page.getByRole("button", { name: "Give team KPI" }).click();
  await expect(page.getByTestId("form-status")).toContainText(
    "Given to 2 people.",
  );

  const given = page.getByRole("table", {
    name: "People who have this team KPI",
  });
  await expect(given.getByRole("row")).toHaveCount(3); // header + 2
  await expect(given.getByText("Waiting for agreement")).toHaveCount(2);

  // Ali is told (earlier runs' messages stay in the dev database).
  await actAs(page, "Ali Raza");
  await page.goto("/notifications");
  await expect(
    page
      .getByText("Fatima Zaidi gave you a KPI: Active merchants in Lahore")
      .first(),
  ).toBeVisible();
});

test("the weight limits in force are the backend's", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 5);
  await signInAs(page, "Ayesha Rahman");
  await publishedScorecard(page, year);
  await actAs(page, "Fatima Zaidi");
  await page.goto(`/team/team-kpis/new?year=${year}`);
  const form = page.getByRole("form", { name: "New team KPI" });
  await waitForHydration(form.getByLabel("Scorecard line it supports"));
  await form
    .getByLabel("Scorecard line it supports")
    .selectOption({ label: "Service revenue" });
  await form.getByLabel("KPI", { exact: true }).fill("Collections");
  await form.getByLabel("Target").fill("50");
  await form.getByRole("button", { name: "Create team KPI" }).click();
  await page.getByRole("checkbox", { name: "Give to Ali Raza" }).check();
  await page.getByLabel("Weight for each person (%)").fill("60");
  await page.getByRole("button", { name: "Give team KPI" }).click();
  await expect(
    page.getByText(/^Weight must be between [\d.]+% and [\d.]+%\.$/).first(),
  ).toBeVisible();
});

test("scorecard screens are accessible", async ({ page }, testInfo) => {
  const year = yearFor(testInfo, 6);
  await signInAs(page, "Ayesha Rahman");
  await page.goto(`/scorecards?year=${year}`);
  await expectNoViolations(page, "scorecards with the start form");
  await publishedScorecard(page, year);
  await expectNoViolations(page, "published scorecard, editor");
  await page.getByRole("button", { name: "Merchant growth" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoViolations(page, "line panel");
});
