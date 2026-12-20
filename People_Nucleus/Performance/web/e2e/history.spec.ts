import { execFileSync } from "node:child_process";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { actAs, backendPython, expectNoViolations, signInAs } from "./helpers";

// The ENABLE history end to end (I-12; A-218 to A-221): made-up ENABLE
// reports for 2025 (`try-enable-history`, through the real importer). Zain
// Abbas reads his own past years on My performance; his manager Imran
// Chaudhry reads them on Zain's page and on Zain's rating; his peer Nadia
// Hussain sees none of them. Read only: there is nothing to change.
//
// Ratings needs a plan year that is set up: `try-bonus 2030` gives one with
// Zain rated, as bonus.spec.ts does (2030 is cleared by the global setup;
// run again, try-bonus changes nothing).

const BACKEND = path.resolve(__dirname, "../../backend");
const PERSON = "Zain Abbas"; // P024
const MANAGER = "Imran Chaudhry"; // P020, Zain's manager
const PEER = "Nadia Hussain"; // P021, reports to Imran too
const RATED_YEAR = 2030;

function stand_in(...args: string[]) {
  execFileSync(backendPython(), ["-m", "app.platform.stand_in", ...args], {
    cwd: BACKEND,
    stdio: "inherit",
  });
}

test.beforeAll(() => {
  stand_in("try-enable-history");
});

test("a person and their manager read the past years; a peer does not", async ({
  page,
}) => {
  await signInAs(page, PERSON);
  await page.goto("/");
  const past = page.getByRole("region", { name: "Past years" });
  await expect(past).toBeVisible();
  await expect(past).toContainText("before this system. Read only.");

  // The newest year is open: goals with ENABLE's weights and states, the
  // team goal from the manager, the reviews and the final rating.
  const year = past.getByTestId("past-year-2025");
  await expect(year).toHaveAttribute("open", "");
  await expect(year.getByTestId("past-rating")).toHaveText("EE");
  await expect(year).toContainText("ENABLE: Exceeds Expectation");
  const goals = year.getByRole("list", { name: "Goals", exact: true });
  await expect(goals).toContainText("Grow merchant base");
  await expect(goals).toContainText("40%");
  await expect(goals).toContainText("Submitted, not approved");
  await expect(
    year.getByRole("list", { name: "Team goals given to them" }),
  ).toContainText(`From ${MANAGER}`);
  const yearEnd = year.getByTestId("past-review-H2");
  await expect(yearEnd).toContainText("Year-end review (H2)");
  await expect(yearEnd).toContainText("Embodies Jazz Values");
  await expect(
    yearEnd.getByRole("table", { name: "Competencies, scored 0 to 8" }),
  ).toContainText("Earn Trust");

  // What was written stays folded until asked for.
  const written = yearEnd.getByText("What was written", { exact: true });
  await expect(yearEnd.getByText("Well done")).toBeHidden();
  await written.click();
  await expect(yearEnd.getByText("Well done")).toBeVisible();
  await expectNoViolations(page, "Past years on My performance");

  // Nothing in it can be changed: no button, form or field.
  await expect(
    past.locator("button, form, input, textarea, select"),
  ).toHaveCount(0);

  // The manager reads the same on Zain's page (P1) ...
  await actAs(page, MANAGER);
  await page.goto("/?owner=P024#past-years");
  const theirs = page.getByRole("region", { name: "Past years" });
  await expect(theirs).toContainText(`${PERSON}'s record from ENABLE`);
  await expect(theirs.getByTestId("past-rating")).toHaveText("EE");

  // ... and on Zain's rating (P3).
  stand_in("try-bonus", String(RATED_YEAR));
  await page.goto(
    `/ratings?tab=people&year=${RATED_YEAR}&person=P024#past-years`,
  );
  await expect(page.getByTestId("rating-detail")).toContainText(PERSON);
  const onRating = page.getByRole("region", { name: "Past years" });
  await expect(onRating.getByTestId("past-review-H2")).toBeVisible();
  await expectNoViolations(page, "Past years on a person's rating");

  // A peer sees no one's past years but their own (Nadia has none).
  await actAs(page, PEER);
  await page.goto("/?owner=P024");
  await expect(page.getByRole("region", { name: "Past years" })).toHaveCount(0);
});
