import { expect, test, type Page } from "@playwright/test";

import { actAs, signInAs } from "./helpers";

// Run-time settings (plan 1A): only the CPO changes them (DM-09, R-07), each
// change needs a reason and is kept. The database outlives a test run, so
// every test changes a value to something other than what is in force.

const CPO = "Bilal Siddiqui";

async function openSetting(page: Page, title: string) {
  await page.getByRole("button", { name: title, exact: true }).click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: title })).toBeVisible();
  return panel;
}

async function inForce(page: Page): Promise<string> {
  return (await page.getByTestId("setting-in-force").innerText()).trim();
}

/** Counts the settings form's Server Action calls from now on. */
function countSubmissions(page: Page) {
  const count = { sent: 0 };
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/settings")) {
      count.sent += 1;
    }
  });
  return count;
}

test.beforeEach(async ({ page }) => {
  await signInAs(page, CPO);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("the CPO changes a limit with a reason and sees it kept", async ({
  page,
}) => {
  const panel = await openSetting(page, "Largest weight for one KPI");
  const next = (await inForce(page)).startsWith("35%") ? "36" : "35";

  await panel.getByLabel("Largest weight for one KPI (%)").fill(next);
  await panel.getByLabel("Reason").fill(`End-to-end check: ${next}%`);
  await panel.getByRole("button", { name: "Save change" }).click();

  await expect(page.getByTestId("setting-saved")).toHaveText(
    `Saved. ${next}% is in force now.`,
  );
  await expect(page.getByTestId("setting-in-force")).toHaveText(`${next}%`);
  const latest = panel.getByRole("listitem").first();
  await expect(latest).toContainText(`${next}%`);
  await expect(latest).toContainText(CPO);
  await expect(latest).toContainText(`End-to-end check: ${next}%`);
  // The form starts again from the new value, with an empty reason.
  await expect(panel.getByLabel("Largest weight for one KPI (%)")).toHaveValue(
    next,
  );
  await expect(panel.getByLabel("Reason")).toHaveValue("");
});

test("a missing reason is caught before sending", async ({ page }) => {
  const panel = await openSetting(page, "Keep the audit log for");
  const submissions = countSubmissions(page);
  await panel.getByRole("button", { name: "Save change" }).click();
  const summary = page.getByTestId("error-summary");
  await expect(summary).toBeFocused();
  await expect(
    summary.getByRole("link", { name: "Reason: Required." }),
  ).toBeVisible();
  expect(submissions.sent).toBe(0);
});

test("a limit the backend refuses is explained beside its field", async ({
  page,
}) => {
  const panel = await openSetting(page, "Smallest weight for one KPI");
  await panel.getByLabel("Smallest weight for one KPI (%)").fill("45");
  await panel.getByLabel("Reason").fill("Too high on purpose");
  await panel.getByRole("button", { name: "Save change" }).click();

  const field = panel.getByLabel("Smallest weight for one KPI (%)");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(
    /Must be below the maximum, \d+(\.\d+)?%\./,
  );
  await expect(page.getByTestId("error-summary")).toBeFocused();
});

test("the Goal Agent is switched off for one entity only", async ({ page }) => {
  const panel = await openSetting(page, "Goal Agent: JazzCash");
  const next = (await inForce(page)).startsWith("On") ? "Off" : "On";
  await panel.getByLabel(next, { exact: true }).check();
  await panel
    .getByLabel("Reason")
    .fill(`Switched ${next} by the end-to-end check`);
  await panel.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByTestId("setting-in-force")).toHaveText(next);

  await page.keyboard.press("Escape");
  const jazzCash = page.getByRole("row", { name: /Goal Agent: JazzCash/ });
  await expect(jazzCash).toContainText(next);
  // Never changed by these tests: still its starting value.
  const jazzMobile = page.getByRole("row", { name: /Goal Agent: Jazz Mobile/ });
  await expect(jazzMobile).toContainText("Starting value");
});

test("the AI agents' switches are grouped, and one pauses an agent everywhere", async ({
  page,
}) => {
  // A-41, A-45: grouped under their own chip. Every agent is built since
  // plan R2-3C (the Forecast Agent), so none says "Not built yet".
  await page
    .getByRole("group", { name: "Group" })
    .getByRole("button", { name: /^AI agents/ })
    .click();
  await expect(
    page.getByRole("button", { name: "Largest weight for one KPI" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("row", { name: /Scorecard Forecast Agent, every entity/ }),
  ).toBeVisible();
  await expect(page.getByText("Not built yet")).toHaveCount(0);

  const title = "Goal Agent, every entity";
  try {
    const panel = await openSetting(page, title);
    if ((await inForce(page)).startsWith("Off")) {
      await panel.getByLabel("On", { exact: true }).check();
      await panel.getByLabel("Reason").fill("Back on before the check");
      await panel.getByRole("button", { name: "Save change" }).click();
      await expect(page.getByTestId("setting-in-force")).toHaveText("On");
    }
    await panel.getByLabel("Off", { exact: true }).check();
    await panel.getByLabel("Reason").fill("Paused everywhere by the check");
    await panel.getByRole("button", { name: "Save change" }).click();
    await expect(page.getByTestId("setting-in-force")).toHaveText("Off");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Off for every entity at once: Zain Abbas (Jazz Mobile) is told so.
    await actAs(page, "Zain Abbas");
    await page.goto("/kpis/new?year=2031");
    await expect(page.getByTestId("agent-off")).toBeVisible();
    await expect(page.getByRole("form", { name: "Goal Agent" })).toHaveCount(0);
  } finally {
    // Put it back on, whatever happened above.
    await page.keyboard.press("Escape");
    await actAs(page, CPO);
    await page.goto(
      `/settings?open=${encodeURIComponent("agent_enabled_everywhere.goal")}`,
    );
    const panel = page.getByRole("dialog");
    if ((await inForce(page)).startsWith("Off")) {
      await panel.getByLabel("On", { exact: true }).check();
      await panel.getByLabel("Reason").fill("Back on after the check");
      await panel.getByRole("button", { name: "Save change" }).click();
      await expect(page.getByTestId("setting-in-force")).toHaveText("On");
    }
  }
});

test("an open setting can be linked to", async ({ page }) => {
  await page.goto("/settings?open=holidays");
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "Holidays" }),
  ).toBeVisible();
});

test("closing the panel returns focus to the setting", async ({ page }) => {
  await openSetting(page, "Weekend days");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Weekend days", exact: true }),
  ).toBeFocused();
});

test("anyone but the CPO is told it is not their role", async ({ page }) => {
  await actAs(page, "Ayesha Rahman"); // Group CEO: not even the CEO (DM-09)
  await page.goto("/settings");
  await expect(page.getByText("Not part of your role")).toBeVisible();
});
