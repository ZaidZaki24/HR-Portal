import { execFileSync } from "node:child_process";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  actAs,
  backendPython,
  expectNoViolations,
  signInAs,
  waitForHydration,
} from "./helpers";

// Plan R3-3A end to end (F59; A-201 to A-212): with the pay gate open,
// Rewards takes the eligibility snapshot and runs the bonus, what-if and
// final; one person's result shows how it was worked out; the HRBP sees
// their unit's final run only and leaves someone out with a reason, which
// counts from Rewards' next snapshot; an employee sees no one's bonus.
//
// The year: the gate needs locked scorecards and ratings, which `try-bonus`
// writes in a year that has none, and every plan-year slot already holds
// another test's. 2030 is cleared by the global setup and used by no slot,
// so the journey runs once, on desktop: the phone run would meet it.

const BACKEND = path.resolve(__dirname, "../../backend");
const YEAR = 2030;
const REWARDS = "Sadia Javed"; // P032
const HRBP_JAZZCASH = "Rabia Anwar"; // P030
const EMPLOYEE = "Ali Raza"; // P012, JazzCash L2, rated ME by try-bonus
const LEFT_OUT = "Saad Ahmed"; // P016, JazzCash
const CPO = "Bilal Siddiqui"; // P002
const PEOPLE_COMMITTEE = "Shazia Karim"; // P060

function tryBonus(year: number) {
  // The BRD's 2025 rules approved, the scorecards and ratings locked (made up).
  execFileSync(
    backendPython(),
    ["-m", "app.platform.stand_in", "try-bonus", String(year)],
    { cwd: BACKEND, stdio: "inherit" },
  );
}

async function step(page: Page, label: string, confirm: string) {
  const button = page.getByRole("button", { name: label, exact: true });
  await waitForHydration(button);
  await button.click();
  await page.getByRole("button", { name: confirm, exact: true }).click();
}

test("Rewards runs the bonus, the HRBP sees their unit and leaves someone out @smoke", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "one run: see the year above");
  tryBonus(YEAR);

  // Rewards: the gate is open; the snapshot, a what-if run and a final run.
  await signInAs(page, REWARDS);
  await page.goto(`/pay?tab=bonus&year=${YEAR}`);
  await expect(
    page.getByRole("navigation", { name: "Pay" }).getByRole("link", {
      name: "Bonus",
    }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Pay gate: open" }),
  ).toBeVisible();
  await step(page, "Take the snapshot", "Take it");
  await expect(
    page.getByText(/^Snapshot 1 taken: \d+ of 25 people/),
  ).toBeVisible();
  await step(page, "Run what-if", "Run what-if");
  await expect(page.getByText(/^What-if run 1 done:/)).toBeVisible();
  await step(page, "Run final", "Run final");
  await expect(page.getByText(/^Final run 2 done:/)).toBeVisible();
  const table = page.getByRole("table", { name: "Bonus by person" });
  await expect(table).toContainText(EMPLOYEE);
  await expect(table).toContainText("PKR 688,680");
  await expectNoViolations(page, "bonus run");

  // One person: how the engine worked it out, in its own figures.
  await table.getByRole("link", { name: EMPLOYEE }).click();
  const person = page.getByRole("region", { name: EMPLOYEE });
  await expect(person).toContainText("Final run 2");
  await expect(person).toContainText("2.87");
  await expect(person.getByTestId("bonus-steps")).toContainText(
    "Unit 50% at 91.3%, Individual 50% at 100%",
  );
  await expect(person.getByTestId("bonus-steps")).toContainText(
    "365 of 365 days",
  );
  await expectNoViolations(page, "a person's bonus");

  // The HRBP: their unit's final run, no gate, no what-if.
  await actAs(page, HRBP_JAZZCASH);
  await page.goto(`/pay?tab=bonus&year=${YEAR}`);
  await expect(
    page.getByRole("heading", { name: /^Final run 2,/ }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /Pay gate/ })).toHaveCount(0);
  const hrbpTable = page.getByRole("table", { name: "Bonus by person" });
  await expect(hrbpTable).toContainText(EMPLOYEE);
  await expect(hrbpTable).not.toContainText("Zain Abbas"); // Consumer

  // ...and leaves someone out, with a reason.
  await hrbpTable.getByRole("link", { name: LEFT_OUT }).click();
  const form = page.getByRole("form", {
    name: "Bring in or leave out of the bonus",
  });
  await waitForHydration(
    form.getByRole("button", { name: "Save the exception" }),
  );
  await form.getByRole("button", { name: "Save the exception" }).click();
  await expect(form.getByTestId("error-summary")).toBeVisible();
  await form
    .getByRole("radio", { name: "Leave them out of the bonus" })
    .check();
  await form.getByLabel("Reason").fill("Case under review, e2e run");
  await form.getByRole("button", { name: "Save the exception" }).click();
  await expect(form.getByTestId("form-status")).toContainText(
    "It counts from Rewards' next snapshot.",
  );
  await expect(page.getByRole("region", { name: LEFT_OUT })).toContainText(
    "Changes (1)",
  );
  await expectNoViolations(page, "an HRBP's exception");

  // Rewards' next snapshot, and the run over it, have them out.
  await actAs(page, REWARDS);
  await page.goto(`/pay?tab=bonus&year=${YEAR}`);
  await step(page, "Take a new snapshot", "Take it");
  await expect(page.getByText(/^Snapshot 2 taken:/)).toBeVisible();
  await expect(page.getByTestId("bonus-snapshot")).toContainText(
    "1 change since the snapshot before",
  );
  await step(page, "Run what-if", "Run what-if");
  await expect(page.getByText(/^What-if run 3 done:/)).toBeVisible();
  await page.goto(`/pay?tab=bonus&year=${YEAR}&person=P016`);
  await expect(page.getByRole("region", { name: LEFT_OUT })).toContainText(
    "Left out by the HRBP",
  );

  // An employee sees no one's bonus before the CPO's pay release date.
  await actAs(page, EMPLOYEE);
  await page.goto(`/pay?tab=bonus&year=${YEAR}`);
  await expect(page.getByText("PKR 688,680")).toHaveCount(0);
  await expect(
    page.getByRole("table", { name: "Bonus by person" }),
  ).toHaveCount(0);
});

// Plan R3-3C (A-247, A-248): the People Committee approves the newest final
// run with a reason; once the CPO's pay release date passes, the employee
// reads their letter, with how it was worked out, and acknowledges it. It
// follows the journey above in 2030 (desktop only); run alone, it makes its
// own snapshot and final run.
test("The People Committee approves the bonus and the employee acknowledges their letter", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "one run: see the year above");
  tryBonus(YEAR);

  await signInAs(page, REWARDS);
  await page.goto(`/pay?tab=bonus&year=${YEAR}`);
  const snapshotButton = page.getByRole("button", {
    name: /^Take (the|a new) snapshot$/,
  });
  await waitForHydration(snapshotButton);
  await snapshotButton.click();
  await page.getByRole("button", { name: "Take it", exact: true }).click();
  await expect(page.getByText(/^Snapshot \d+ taken:/)).toBeVisible();
  await step(page, "Run final", "Run final");
  await expect(page.getByText(/^Final run \d+ done:/)).toBeVisible();
  await expect(page.getByTestId("bonus-awaiting")).toContainText(
    /Final run \d+ waits for the People Committee/,
  );

  // A People Committee member decides, with the meeting's reference.
  await actAs(page, PEOPLE_COMMITTEE);
  await page.goto(`/pay?tab=bonus&year=${YEAR}`);
  const decision = page.getByRole("form", {
    name: "The People Committee's decision",
  });
  await waitForHydration(
    decision.getByRole("button", { name: "Record the decision" }),
  );
  await decision.getByRole("button", { name: "Record the decision" }).click();
  await expect(decision.getByTestId("error-summary")).toBeVisible();
  await decision
    .getByRole("radio", { name: "Approve: this run is the one paid" })
    .check();
  await decision
    .getByLabel("Reason or minute reference")
    .fill("People Committee minute 4.2, e2e run");
  await decision.getByRole("button", { name: "Record the decision" }).click();
  await expect(page.getByTestId("bonus-in-force")).toContainText(
    /In force: Final run \d+, approved on/,
  );
  await expectNoViolations(page, "the People Committee's approval");

  // The CPO sets the year's pay release date to today.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  await actAs(page, CPO);
  await page.goto(`/reward-rules/${YEAR}`);
  const release = page.getByRole("form", { name: "Set a release date" });
  await waitForHydration(
    release.getByRole("button", { name: "Save the date" }),
  );
  await release.getByRole("radio", { name: "Pay", exact: true }).check();
  await release.getByLabel("Release date").fill(today);
  await release.getByLabel("Reason").fill("Bonus letters out, e2e run");
  await release.getByRole("button", { name: "Save the date" }).click();
  await expect(page.getByTestId("release-dates")).toContainText("released");

  // The employee reads their letter and acknowledges it.
  await actAs(page, EMPLOYEE);
  await page.goto(`/pay?tab=bonus&year=${YEAR}`);
  const letter = page.getByRole("region", {
    name: `Your ${YEAR} bonus letter`,
  });
  await expect(letter).toContainText("PKR 688,680");
  await expect(letter.getByTestId("bonus-steps")).toContainText(
    "Unit 50% at 91.3%, Individual 50% at 100%",
  );
  await expectNoViolations(page, "a bonus letter");
  const acknowledge = letter.getByRole("form", {
    name: "Acknowledge your bonus letter",
  });
  await waitForHydration(
    acknowledge.getByRole("button", { name: "Acknowledge" }),
  );
  await acknowledge.getByLabel("Your response").fill("Thank you, e2e run");
  await acknowledge.getByRole("button", { name: "Acknowledge" }).click();
  await expect(letter.getByTestId("bonus-letter-acknowledged")).toContainText(
    "Thank you, e2e run",
  );

  // Plan R3-5B (A-284, A-285): the employee asks the Pay Explainer about the
  // letter. The answer is the letter's own figures, with the facts it used;
  // a question it does not answer is refused with where to go.
  const explainer = page.getByRole("region", { name: "Ask the Pay Explainer" });
  const ask = explainer.getByRole("form", {
    name: "Ask the Pay Explainer about your letter",
  });
  await waitForHydration(ask.getByRole("button", { name: "Ask" }));
  await ask.getByRole("button", { name: "Ask" }).click();
  await expect(ask.getByTestId("error-summary")).toBeVisible();
  await ask.getByLabel("Your question").fill("How was my bonus worked out?");
  await ask.getByRole("button", { name: "Ask" }).click();
  const answers = explainer.getByTestId("pay-explainer-answers");
  await expect(answers).toContainText("PKR 688,680.00");
  await expect(answers).toContainText("Written rules");
  await answers.getByText("Where this comes from").first().click();
  await expect(answers).toContainText("Your rating");
  await ask.getByLabel("Your question").fill("What does my colleague earn?");
  await ask.getByRole("button", { name: "Ask" }).click();
  await expect(answers.getByTestId("pay-explainer-answer")).toHaveCount(2);
  await expect(answers).toContainText("Not answered");
  await expect(answers).toContainText("formal dispute");
  await expectNoViolations(page, "the Pay Explainer");

  // Plan R3-5B, second half (A-282, A-290, A-291): the employee disputes the
  // bonus with a reason; the letter still shows; Rewards checks it first.
  await page.goto(`/pay?tab=disputes&year=${YEAR}`);
  const dispute = page.getByRole("form", { name: "Dispute a pay letter" });
  await waitForHydration(dispute.getByRole("button", { name: "Dispute" }));
  await dispute.getByRole("button", { name: "Dispute" }).click();
  await expect(dispute.getByTestId("error-summary")).toBeVisible();
  await dispute.getByRole("radio", { name: "Bonus" }).check();
  await dispute.getByLabel("Why").fill("My leave days look wrong, e2e run");
  await dispute.getByRole("button", { name: "Dispute" }).click();
  const mine = page.getByRole("region", { name: `Your ${YEAR} pay disputes` });
  await expect(mine).toContainText("Waiting for Rewards' check");
  await expect(mine).toContainText("stays out of the payroll file");
  await expectNoViolations(page, "a pay dispute");

  await actAs(page, REWARDS);
  await page.goto(`/pay?tab=disputes&year=${YEAR}`);
  const handled = page.getByRole("region", { name: "Disputes you handle" });
  await handled.getByText(`${EMPLOYEE}: bonus`).click();
  const check = handled.getByRole("form", { name: "Record Rewards' check" });
  await waitForHydration(
    check.getByRole("button", { name: "Record the check" }),
  );
  await check.getByLabel("What you found").fill("Leave days match HR, e2e run");
  await check.getByRole("button", { name: "Record the check" }).click();
  await expect(handled).toContainText("Waiting for the HRBP's decision");
  await expectNoViolations(page, "Rewards' check of a pay dispute");
});
