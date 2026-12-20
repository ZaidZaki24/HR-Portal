import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

import {
  actAs,
  expectNoViolations,
  publishedScorecard,
  signInAs,
  startScorecard,
  yearFor,
} from "./helpers";

// Plan 2C end to end: the Goal Agent on the Add a KPI screen (plain BRD
// sections 5 and 11). The backend runs the stand-in provider here (written
// rules, no AI; playwright.config.ts), so the same words always give the same
// draft. Ali Raza is in JazzCash. Each test works in its own plan year.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";
const GOAL = "Sign up 400 new merchants in Lahore by end of June";

/** One of the CPO's agent switches, set through the API (R-07, A-45). */
async function setSwitch(
  request: APIRequestContext,
  key: string,
  scopeRef: string | null,
  on: boolean,
) {
  const cpo = { "X-Dev-Person": "P002" };
  const rows: { key: string; scope_ref: string | null; etag: string }[] =
    await (await request.get(`${API}/settings`, { headers: cpo })).json();
  const row = rows.find((r) => r.key === key && r.scope_ref === scopeRef)!;
  const changed = await request.put(`${API}/settings/${key}`, {
    headers: {
      ...cpo,
      "If-Match": row.etag,
      "Idempotency-Key": crypto.randomUUID(),
    },
    data: {
      value: on,
      scope_ref: scopeRef,
      reason: `Set ${on ? "on" : "off"} by the Goal Agent browser check`,
    },
  });
  expect(changed.status()).toBe(200);
}

/** The CPO's switch for JazzCash, so each test starts known. The switch for
 * every entity is put back on too, in case a settings check left it off. */
async function setAgent(request: APIRequestContext, on: boolean) {
  await setSwitch(request, "agent_enabled_everywhere.goal", null, true);
  await setSwitch(request, "agent_enabled.goal", "JAZZCASH", on);
}

async function draftFrom(page: Page, text: string) {
  const agent = page.getByRole("form", { name: "Goal Agent" });
  await agent.getByLabel("Your goal, in your own words").fill(text);
  await agent.getByRole("button", { name: /Draft a KPI|Draft again/ }).click();
  await expect(page.getByTestId("goal-draft")).toBeVisible();
  return page.getByTestId("goal-draft");
}

test("a goal in plain words becomes a draft the person uses, edits and submits", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 15);
  await setAgent(request, true);
  await signInAs(page, "Ayesha Rahman");
  await publishedScorecard(page, year);

  await actAs(page, "Ali Raza");
  await page.goto(`/kpis/new?year=${year}`);
  const draft = await draftFrom(page, GOAL);

  // Marked as a draft, with the parent that shares words with the goal first.
  await expect(draft.getByText("Draft", { exact: true })).toBeVisible();
  await expect(draft.getByText("A suggestion, not a decision.")).toBeVisible();
  await expect(draft.getByText("400 merchants", { exact: true })).toBeVisible();
  await expect(draft.getByText(`30 Jun ${year}`)).toBeVisible();
  const first = draft.getByRole("radio").first();
  await expect(first).toBeChecked();
  await expect(
    draft.getByText(`JazzWorld ${year} › Merchant growth`),
  ).toBeVisible();
  await expect(
    draft.getByText("Shares “merchant” with your goal."),
  ).toBeVisible();
  await expect(draft.getByText("Measurable: Looks fine")).toBeVisible();
  await expect(
    draft.getByText("Not easier than last year: Not available yet"),
  ).toBeVisible();

  // Sources and confidence are one tap away (section 11), and say plainly
  // that no AI model was used.
  await draft.getByText("Sources and confidence", { exact: true }).click();
  await expect(draft.getByText("The number 400 in your words.")).toBeVisible();
  await expect(
    draft.getByText(/^High\. Every part comes from your words/),
  ).toBeVisible();
  await expect(draft.getByText(/^Written rules standing in/)).toBeVisible();
  await expectNoViolations(page, "Goal Agent draft with sources");

  // Using it fills the form; everything stays editable.
  await draft.getByRole("button", { name: "Use this draft" }).click();
  const form = page.getByRole("form", { name: "Add a KPI" });
  await expect(form.getByLabel("KPI", { exact: true })).toHaveValue(GOAL);
  await expect(form.getByLabel("Target")).toHaveValue("400");
  await expect(form.getByLabel("Unit")).toHaveValue("merchants");
  await expect(form.getByLabel("Due date")).toHaveValue(`${year}-06-30`);
  await expect(form.getByLabel("Links to")).toHaveValue(/^scorecard_line:/);
  await expect(form.getByLabel("Weight (%)")).toHaveValue("");

  await form.getByLabel("Target").fill("450");
  await form.getByLabel("Weight (%)").fill("20");
  await form.getByRole("button", { name: "Submit to manager" }).click();
  await expect(page.getByTestId("kpi-state")).toHaveText(
    "Waiting for agreement",
  );
  await expect(page.getByText("450 merchants").first()).toBeVisible();
  await page.getByText("Versions (1)").click();
  await expect(page.getByText("From a Goal Agent draft")).toBeVisible();
});

test("a draft can be rejected, and a vague goal is flagged", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 16);
  await setAgent(request, true);
  await signInAs(page, "Ali Raza");
  await page.goto(`/kpis/new?year=${year}`);

  const vague = await draftFrom(page, "do better");
  await expect(vague.getByText("Specific: Look at this")).toBeVisible();
  await expect(
    vague.getByText("No number or date found. Say how much, or by when."),
  ).toBeVisible();
  // No scorecard is published for this year: nothing to suggest.
  await expect(vague.getByText(/Nothing to link to yet/)).toBeVisible();

  await vague.getByRole("button", { name: "Reject draft" }).click();
  await expect(page.getByTestId("draft-rejected")).toBeVisible();
  await expect(page.getByTestId("goal-draft")).toHaveCount(0);
  // The form is untouched and still works by hand.
  const form = page.getByRole("form", { name: "Add a KPI" });
  await expect(form.getByLabel("KPI", { exact: true })).toHaveValue("");
  await expectNoViolations(page, "Add a KPI after rejecting a draft");
});

test("the agent is not offered where the CPO has switched it off", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 17);
  await setAgent(request, false);
  try {
    await signInAs(page, "Ali Raza");
    await page.goto(`/kpis/new?year=${year}`);
    await expect(page.getByTestId("agent-off")).toContainText(
      "The Goal Agent is switched off for your entity.",
    );
    await expect(page.getByRole("form", { name: "Goal Agent" })).toHaveCount(0);
    await expect(page.getByRole("form", { name: "Add a KPI" })).toBeVisible();

    // Jazz Mobile is untouched: Zain Abbas still gets the box.
    await actAs(page, "Zain Abbas");
    await page.goto(`/kpis/new?year=${year}`);
    await expect(page.getByRole("form", { name: "Goal Agent" })).toBeVisible();
  } finally {
    await setAgent(request, true);
  }
});

test("the CEO drafts a JazzWorld scorecard line with the Goal Agent", async ({
  page,
  request,
}, testInfo) => {
  // The CEO's goals are the JazzWorld scorecard; a new line starts from
  // their own words (owner, 20 Oct 2026, A-107). A line links to nothing.
  const year = yearFor(testInfo, 29);
  await setAgent(request, true);
  await signInAs(page, "Ayesha Rahman");
  await startScorecard(page, year, "JazzWorld", `JazzWorld ${year}`);
  await page.getByRole("button", { name: "Add a line" }).click();

  const draft = await draftFrom(page, GOAL);
  await expect(draft.getByText("Suggested parents")).toHaveCount(0);
  await expect(draft.getByRole("radio")).toHaveCount(0);
  await draft.getByRole("button", { name: "Use this draft" }).click();

  const form = page.getByRole("form", { name: "Add a line" });
  await expect(form.getByLabel("Measure", { exact: true })).not.toHaveValue("");
  // Optional fields are labelled "Target value (optional)".
  await expect(form.getByLabel(/^Target value/)).toHaveValue("400");
  await form.getByLabel("Weight (%)", { exact: true }).fill("100");
  await form.getByRole("button", { name: "Add line" }).click();
  await expect(form.getByTestId("form-status")).toContainText("Added.");
});
