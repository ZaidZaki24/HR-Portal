import { expect, test, type Page } from "@playwright/test";

import {
  actAs,
  expectNoViolations,
  publishedScorecard,
  signInAs,
  yearFor,
} from "./helpers";

// Plan 2B end to end: an employee's KPI from draft to active, the line
// manager's answers, a mid-year change and monthly progress (plain BRD
// section 5; DM-05 to DM-08), through the browser, the web app, the backend
// and the database. Ali Raza reports to Fatima Zaidi. Each test works in its
// own plan year from 2030 on.

function state(page: Page) {
  return page.getByTestId("kpi-state");
}

/** Open a KPI waiting for the signed-in line manager, from the Team screen. */
async function openWaiting(page: Page, name: string) {
  await page.goto("/team");
  await page
    .getByRole("table", { name: "KPIs waiting for you to agree" })
    .getByRole("link", { name })
    .click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

async function openOwn(page: Page, year: number, name: string) {
  await page.goto(`/?year=${year}`);
  await page
    .getByRole("table", { name: "KPIs, check-ins and feedback" })
    .getByRole("link", { name })
    .click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("a KPI goes from a draft to active, with the manager asking for a change on the way @smoke", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 11);
  const name = `Sign up merchants ${year}`;
  await signInAs(page, "Ayesha Rahman");
  await publishedScorecard(page, year);

  // Ali adds a KPI. The weight limit is the backend's and shows beside the field.
  await actAs(page, "Ali Raza");
  await page.goto(`/?year=${year}`);
  await expect(page.getByTestId("weight-summary")).toContainText(
    "0% allocated, 100% unallocated.",
  );
  await page.getByRole("link", { name: "Add a KPI" }).click();
  const form = page.getByRole("form", { name: "Add a KPI" });
  await form.getByLabel("KPI", { exact: true }).fill(name);
  await form.getByLabel("Links to").selectOption({ label: "Merchant growth" });
  await form.getByLabel("Weight (%)").fill("60");
  await form.getByLabel("Unit").fill("merchants");
  await form.getByLabel("Target").fill("400");
  await form.getByRole("button", { name: "Submit to manager" }).click();
  await expect(page.getByTestId("error-summary")).toBeFocused();
  await expect(
    form.getByText(/Weight must be between [\d.]+% and [\d.]+%\./),
  ).toHaveCount(2);
  await expectNoViolations(page, "KPI form with errors");

  await form.getByLabel("Weight (%)").fill("20");
  await form.getByRole("button", { name: "Submit to manager" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(state(page)).toHaveText("Waiting for agreement");
  await expect(
    page.getByRole("button", { name: "Agree", exact: true }),
  ).toHaveCount(0);

  // Fatima, his line manager, finds it waiting and asks for a change.
  await actAs(page, "Fatima Zaidi");
  await openWaiting(page, name);
  await expectNoViolations(page, "KPI waiting for the manager");
  const sendBack = page.getByRole("form", { name: "Ask for a change" });
  await sendBack.getByLabel("What to change").fill("Say which segment.");
  await sendBack.getByRole("button", { name: "Ask for a change" }).click();
  await expect(state(page)).toHaveText("Sent back");

  // Ali sees the note, changes the draft and sends it again.
  await actAs(page, "Ali Raza");
  await page.goto(`/?year=${year}`);
  // Its own column on a wide screen; the start of the row's second line on a
  // phone (A-102).
  await expect(
    page
      .getByRole("table", { name: "KPIs, check-ins and feedback" })
      .getByText(/^Sent back( · |$)/)
      .filter({ visible: true }),
  ).toBeVisible();
  await expectNoViolations(page, "my performance with a KPI");
  await openOwn(page, year, name);
  await expect(page.getByTestId("kpi-note")).toContainText(
    "Say which segment.",
  );
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("form", { name: "Edit KPI" });
  await expect(edit.getByLabel("Target")).toHaveValue("400");
  await edit
    .getByRole("textbox", { name: /^Evidence/ })
    .fill("Merchant dashboard, retail segment");
  await edit.getByRole("button", { name: "Submit to manager" }).click();
  await expect(state(page)).toHaveText("Waiting for agreement");

  // Fatima agrees: it is active at once.
  await actAs(page, "Fatima Zaidi");
  await openWaiting(page, name);
  await page.getByRole("button", { name: "Agree", exact: true }).click();
  await expect(state(page)).toHaveText("Active");

  await actAs(page, "Ali Raza");
  await page.goto(`/?year=${year}`);
  await expect(page.getByTestId("weight-summary")).toContainText(
    "20% allocated, 80% unallocated.",
  );
  await page.goto("/notifications");
  await expect(
    page.getByText(`Fatima Zaidi agreed your KPI: ${name}`).first(),
  ).toBeVisible();
});

test("progress is recorded monthly and a mid-year change keeps both versions", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 12);
  const name = `Cut onboarding time ${year}`;
  await signInAs(page, "Ayesha Rahman");
  await publishedScorecard(page, year);

  await actAs(page, "Ali Raza");
  await page.goto(`/kpis/new?year=${year}`);
  const form = page.getByRole("form", { name: "Add a KPI" });
  await form.getByRole("radio", { name: "Lower is better" }).check();
  await form.getByLabel("KPI", { exact: true }).fill(name);
  await form.getByLabel("Links to").selectOption({ label: "Service revenue" });
  await form.getByLabel("Weight (%)").fill("25");
  await form.getByLabel("Unit").fill("days");
  await form.getByLabel("Target").fill("5");
  await form.getByRole("button", { name: "Submit to manager" }).click();
  await expect(state(page)).toHaveText("Waiting for agreement");

  await actAs(page, "Fatima Zaidi");
  await openWaiting(page, name);
  await page.getByRole("button", { name: "Agree", exact: true }).click();
  await expect(state(page)).toHaveText("Active");

  // Ali records January, then corrects it.
  await actAs(page, "Ali Raza");
  await openOwn(page, year, name);
  // The owner's progress form is open already, on the month after the latest.
  const progress = page.getByRole("form", { name: "Record progress" });
  await expect(progress).toBeVisible();
  await progress.getByLabel("Month").selectOption(`${year}-01-01`);
  await progress.getByLabel("Actual").fill("9");
  await progress.getByRole("radio", { name: "At risk" }).check();
  await progress.getByRole("button", { name: "Save progress" }).click();
  await expect(progress.getByTestId("form-status")).toHaveText("Saved.");
  const months = page.getByRole("table", { name: "Monthly progress" });
  await expect(months.getByText(`January ${year}`)).toBeVisible();
  await expect(months.getByText("9 days")).toBeVisible();
  await progress.getByLabel("Actual").fill("8");
  await progress.getByRole("button", { name: "Save progress" }).click();
  await expect(months.getByText("8 days")).toBeVisible();
  await expect(months.getByRole("row")).toHaveCount(2); // header + January
  await expectNoViolations(page, "active KPI with progress");

  // He proposes a mid-year change; the agreed version stays in force.
  await page.getByRole("link", { name: "Propose a change" }).click();
  const change = page.getByRole("form", { name: "Propose a mid-year change" });
  await change.getByLabel("Target").fill("7");
  await change.getByRole("button", { name: "Propose change" }).click();
  await expect(page.getByTestId("error-summary")).toBeFocused(); // no reason yet
  await change
    .getByLabel("Reason for the change")
    .fill("The new checks add two days.");
  await change.getByRole("button", { name: "Propose change" }).click();
  await expect(state(page)).toHaveText("Change waiting for agreement");
  const compare = page.getByRole("table", {
    name: "The version in force and the proposed change",
  });
  await expect(compare.getByRole("row", { name: /Target/ })).toContainText(
    "5 days",
  );
  await expect(compare.getByRole("row", { name: /Target/ })).toContainText(
    "7 days",
  );
  await expectNoViolations(page, "KPI with a proposed change");

  await actAs(page, "Fatima Zaidi");
  await openWaiting(page, name);
  await expect(page.getByTestId("kpi-note")).toContainText(
    "The new checks add two days.",
  );
  await page.getByRole("button", { name: "Agree the change" }).click();
  await expect(state(page)).toHaveText("Active");
  await page.getByText("Versions (2)").click();
  const versions = page.getByRole("table", { name: "Versions of this KPI" });
  await expect(versions.getByText("Replaced")).toBeVisible();
  await expect(versions.getByText("In force")).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a draft can be saved unfinished, and discarded if never submitted", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 13);
  const name = `Launch the merchant app ${year}`;
  await signInAs(page, "Ali Raza");
  await page.goto(`/kpis/new?year=${year}`);
  const form = page.getByRole("form", { name: "Add a KPI" });
  await form.getByLabel("KPI", { exact: true }).fill(name);
  await form.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(state(page)).toHaveText("Draft");
  await expectNoViolations(page, "draft KPI");

  // Submitting says what is still missing, in the backend's words.
  await page.getByRole("button", { name: "Submit to manager" }).click();
  await expect(page.getByTestId("submit-result")).toContainText(
    "Choose what this KPI links to.",
  );

  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "My performance" }),
  ).toBeVisible();
  await page.goto(`/?year=${year}`);
  await expect(page.getByText("No KPIs yet")).toBeVisible();
});

test("a manager reads a report's KPIs but nobody outside the line does @smoke", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 14);
  // Its own name per attempt: a retry otherwise finds the first attempt's KPI too.
  const name = `Visit key merchants ${year}${testInfo.retry ? ` (retry ${testInfo.retry})` : ""}`;
  await signInAs(page, "Ali Raza");
  await page.goto(`/kpis/new?year=${year}`);
  const form = page.getByRole("form", { name: "Add a KPI" });
  await form.getByLabel("KPI", { exact: true }).fill(name);
  await form.getByRole("button", { name: "Save as draft" }).click();
  await expect(state(page)).toHaveText("Draft");
  const url = page.url();
  const kpiId = url.split("/").pop();

  await actAs(page, "Fatima Zaidi");
  await page.goto(`/?owner=P012&year=${year}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Ali Raza's KPIs" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a KPI" })).toHaveCount(0);
  await page.goto(`/kpis/${kpiId}`);
  await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);

  // Someone in another unit.
  await actAs(page, "Hina Malik");
  await page.goto(url);
  await expect(page.getByText(/could not be found|not found/i)).toBeVisible();
  await page.goto(`/?owner=P012&year=${year}`);
  await expect(page.getByText(/could not be found|not found/i)).toBeVisible();
});

test("the CEO's Add a KPI opens the JazzWorld scorecard", async ({
  page,
}, testInfo) => {
  // The top of the organisation has no manager and nothing above to link
  // to: their goals are the JazzWorld scorecard (owner, 20 Oct 2026).
  const year = yearFor(testInfo, 28);
  await signInAs(page, "Ayesha Rahman");
  await page.goto(`/kpis/new?year=${year}`);
  await expect(page).toHaveURL(new RegExp(`/scorecards\\?year=${year}$`));
  await publishedScorecard(page, year);
  await page.goto(`/kpis/new?year=${year}`);
  await expect(page).toHaveURL(/\/scorecards\/[0-9a-f-]+$/);
});

test("a CXO's own pages open their unit scorecard", async ({
  page,
}, testInfo) => {
  // A CXO's goals are their department scorecard, as the CEO's are the
  // JazzWorld one (owner, 21 Oct 2026, A-116): no KPIs of their own.
  const year = yearFor(testInfo, 30);
  await signInAs(page, "Hina Malik");
  await page.goto(`/kpis/new?year=${year}`);
  await expect(page).toHaveURL(new RegExp(`/scorecards\\?year=${year}$`));
  await page.goto(`/?year=${year}`);
  await expect(page).toHaveURL(new RegExp(`/scorecards\\?year=${year}$`));
});
