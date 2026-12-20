import { expect, test, type APIRequestContext } from "@playwright/test";

import { actAs, expectNoViolations, mainNav, signInAs } from "./helpers";

// Plan 3C end to end: break-glass (R-08, A-19 to A-22), the AI acceptance
// report (R-09, A-26) and the audit-chain check (A-28), through the browser,
// the web app, the backend and the database. Tahir Butt is Compliance;
// Bilal Siddiqui is the CPO; Shazia Karim sits on the People Committee;
// Ali Raza (P012) is the person looked at.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";
const COMPLIANCE = "Tahir Butt";
const CPO = "Bilal Siddiqui";
const PEOPLE_COMMITTEE = "Shazia Karim";

async function call(
  request: APIRequestContext,
  person: string,
  method: "GET" | "POST",
  path: string,
  data?: unknown,
) {
  const response = await request.fetch(`${API}${path}`, {
    method,
    headers: { "X-Dev-Person": person, "Idempotency-Key": crypto.randomUUID() },
    data,
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(
    true,
  );
  return response.json();
}

/** The dev database outlives a run: close anything Tahir left open on Ali. */
async function closeOpenGrants(request: APIRequestContext) {
  const { grants } = await call(request, "P050", "GET", "/break-glass");
  for (const grant of grants) {
    if (grant.subject.person_ref !== "P012") continue;
    if (grant.state === "active") {
      await call(request, "P050", "POST", `/break-glass/${grant.id}/end`, {});
    } else if (grant.state === "requested") {
      await call(request, "P002", "POST", `/break-glass/${grant.id}/decline`, {
        reason: "Closed before a browser test run",
      });
    }
  }
}

function inDays(days: number): string {
  const day = new Date(Date.now() + days * 86_400_000);
  // Pakistan time is UTC+5: the backend counts days there.
  return new Date(day.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
}

test("Compliance asks, the CPO approves, every view is logged, and access ends", async ({
  page,
  request,
}) => {
  await closeOpenGrants(request);

  // Tahir finds Ali and asks for three days.
  await signInAs(page, COMPLIANCE);
  await mainNav(page).getByRole("link", { name: "Oversight" }).click();
  await expect(page.getByRole("heading", { name: "Oversight" })).toBeVisible();
  await expectNoViolations(page, "Oversight");
  await page.getByRole("link", { name: /Break-glass access/ }).click();
  await page.getByRole("link", { name: "Request access" }).click();
  await page
    .getByRole("searchbox", { name: "Find the person" })
    .fill("Ali Raza");
  await page.getByRole("button", { name: "Find" }).click();
  const form = page.getByRole("form", { name: "Request break-glass access" });
  await form.getByRole("radio", { name: /Ali Raza/ }).check();
  await form.getByLabel("Last day of access").fill(inDays(3));
  await form.getByLabel("Reason").fill("Case 2026-114: expense review");
  await expectNoViolations(page, "Request break-glass access");
  await form.getByRole("button", { name: "Send to the CPO" }).click();
  await expect(
    page.getByRole("heading", { name: "Access to Ali Raza's goals" }),
  ).toBeVisible();
  await expect(page.getByTestId("grant-state")).toHaveText(
    "Waiting for the CPO",
  );
  const grantUrl = page.url();

  // Nothing opens before the CPO answers.
  await page.goto("/?owner=P012");
  await expect(page.getByText(/could not be found|not found/i)).toBeVisible();

  // Bilal approves it as asked.
  await actAs(page, CPO);
  await page.goto(grantUrl);
  await expectNoViolations(page, "Break-glass request (CPO)");
  await page
    .getByRole("form", { name: "Approve access" })
    .getByRole("button", { name: "Approve" })
    .click();
  await expect(page.getByTestId("grant-state")).toHaveText("Active");

  // Tahir opens Ali's goals and is told every view is logged.
  await actAs(page, COMPLIANCE);
  await page.goto(grantUrl);
  await page.getByRole("link", { name: "Open their goals" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Ali Raza's KPIs" }),
  ).toBeVisible();
  await expect(page.getByTestId("break-glass-notice")).toContainText(
    "Every view is logged",
  );
  await expectNoViolations(page, "Goals under break-glass");

  // Bilal sees that view on the request.
  await actAs(page, CPO);
  await page.goto(grantUrl);
  const reads = page.getByRole("table", {
    name: "Views made under this break-glass access",
  });
  await expect(
    reads.getByRole("row", { name: /KPI list/ }).first(),
  ).toContainText(COMPLIANCE);

  // Tahir ends it; Ali's goals close again.
  await actAs(page, COMPLIANCE);
  await page.goto(grantUrl);
  await page
    .getByRole("form", { name: "End access" })
    .getByRole("button", { name: "End access" })
    .click();
  await expect(page.getByTestId("grant-state")).toHaveText("Ended");
  await page.goto("/?owner=P012");
  await expect(page.getByText(/could not be found|not found/i)).toBeVisible();
});

test("the People Committee sees the summary; the CPO also sees managers", async ({
  page,
}) => {
  await signInAs(page, PEOPLE_COMMITTEE);
  await page.goto("/oversight/acceptance");
  await expect(
    page.getByRole("heading", { name: "AI acceptance" }),
  ).toBeVisible();
  const months = page.getByRole("table", {
    name: "AI agents' drafts and their outcomes, by month",
  });
  await expect(months).toBeVisible();
  // One row per built agent (plan R2-1B), named, with its failures to answer.
  await expect(
    months.getByRole("columnheader", { name: /Agent/ }),
  ).toBeVisible();
  await expect(
    months.getByRole("columnheader", { name: /Could not answer/ }),
  ).toBeVisible();
  await expect(
    months.getByRole("cell", { name: "Goal Agent" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "By manager" })).toHaveCount(
    0,
  );
  await expectNoViolations(page, "AI acceptance (People Committee)");

  await actAs(page, CPO);
  await page.goto("/oversight/acceptance");
  await expect(page.getByRole("heading", { name: "By manager" })).toBeVisible();
  await expectNoViolations(page, "AI acceptance (CPO)");
});

test("the CPO runs the audit check and sees the chain whole", async ({
  page,
}) => {
  await signInAs(page, CPO);
  await page.goto("/oversight/audit");
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await page
    .getByRole("button", { name: "Run the check now (development)" })
    .click();
  await expect(page.getByTestId("audit-latest")).toContainText("Whole");
  await expectNoViolations(page, "Audit log");
});

test("people without an oversight role are not offered it", async ({
  page,
}) => {
  await signInAs(page, "Ali Raza");
  await expect(
    mainNav(page).getByRole("link", { name: "Oversight" }),
  ).toHaveCount(0);
  await page.goto("/oversight/audit");
  await expect(page.getByText("Not part of your role")).toBeVisible();
});
