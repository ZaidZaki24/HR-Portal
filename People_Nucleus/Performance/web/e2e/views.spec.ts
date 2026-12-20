import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

import { actAs, expectNoViolations, signInAs, yearFor } from "./helpers";

// Plan 3A end to end: the team list, the stretch heat map (F8), the KPI tree
// (F7) and the 3-minute measure, through the browser, the web app, the
// backend and the database. Data is set up through the backend's API (the
// screens that create it have their own tests) in plan years from 2030 on.
// Fatima Zaidi manages Ali Raza and Zainab; Usman Tariq manages Fatima.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";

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

/** A published JazzWorld scorecard for the year; returns its "Merchant growth" line. */
async function jazzWorld(request: APIRequestContext, year: number) {
  const card = await call(request, "P001", "POST", "/scorecards", {
    plan_year: year,
    type: "JW",
    name: `JazzWorld ${year}`,
  });
  for (const [kpi_name, weight_percent] of [
    ["Service revenue", "60"],
    ["Merchant growth", "40"],
  ]) {
    await call(request, "P001", "POST", `/scorecards/${card.id}/lines`, {
      kpi_name,
      weight_percent,
    });
  }
  const published = await call(
    request,
    "P001",
    "POST",
    `/scorecards/${card.id}/publish`,
  );
  return { card: published, line: published.lines[1].id as string };
}

async function submitKpi(
  request: APIRequestContext,
  person: string,
  year: number,
  line: string,
  name: string,
  extra: Record<string, string> = {},
) {
  return call(request, person, "POST", "/perf/kpis", {
    plan_year: year,
    submit: true,
    content: {
      kpi_type: "quant_up",
      name,
      target: "400",
      weight_percent: "20",
      parent: { type: "scorecard_line", id: line },
      ...extra,
    },
  });
}

function table(page: Page, name: string) {
  return page.getByRole("table", { name });
}

test("the team list shows each person's KPIs and opens their list", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 20);
  const { line } = await jazzWorld(request, year);
  await submitKpi(request, "P012", year, line, `Merchants ${year}`);

  await signInAs(page, "Fatima Zaidi");
  await page.goto(`/team?year=${year}`);
  const people = table(page, "People whose goals you can see");
  const ali = people.getByRole("row", { name: /Ali Raza/ });
  await expect(ali).toContainText("1 waiting for agreement");
  await expect(ali).toContainText("20% of 100%");
  await expect(ali).toContainText("Nothing overdue");
  await expect(people.getByRole("row", { name: /زینب حسین/ })).toContainText(
    "No KPIs yet",
  );

  await ali.getByRole("link", { name: "Ali Raza", exact: true }).click();
  await expect(page).toHaveURL(/owner=P012/);
  await expectNoViolations(page, "a person's KPIs from the team list");
});

test("the heat map shows how much of each team's weight is on stretch", async ({
  page,
  request,
}, testInfo) => {
  test.slow(); // API set-up and two accessibility scans
  const year = yearFor(testInfo, 21);
  const { line } = await jazzWorld(request, year);
  await submitKpi(request, "P012", year, line, `Stretch ${year}`, {
    stretch: "480",
  });
  await submitKpi(request, "P013", year, line, `No stretch ${year}`, {
    weight_percent: "30",
  });

  await signInAs(page, "Usman Tariq");
  await page.goto("/team");
  await page.getByRole("link", { name: "Stretch heat map" }).click();
  await page.goto(`/team/stretch?year=${year}`);
  const teams = table(page, "Stretch by team");
  // Usman sees his own team and Fatima's, below him.
  await expect(
    teams.getByRole("button", { name: "Usman Tariq" }),
  ).toBeVisible();
  const fatima = teams.getByRole("row", { name: /Fatima Zaidi/ });
  await expect(fatima).toContainText("40.0%");
  await expect(fatima).toContainText("1 of 2");
  await expectNoViolations(page, "stretch heat map");

  await fatima.getByRole("button", { name: "Fatima Zaidi" }).click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("1 of 2 people have weight on stretch");
  await expect(
    panel.getByRole("listitem").filter({ hasText: "Ali Raza" }),
  ).toContainText("100.0%");
  await expectNoViolations(page, "a team's stretch panel");
});

test("the tree shows where a KPI fits and what links to a line", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 22);
  const { line } = await jazzWorld(request, year);
  const kpi = await submitKpi(request, "P012", year, line, `Tree ${year}`);
  await submitKpi(request, "P022", year, line, `Consumer ${year}`);

  // Ali: from his KPI to the path above it.
  await signInAs(page, "Ali Raza");
  await page.goto(`/kpis/${kpi.id}`);
  await page
    .getByRole("link", { name: "Where it fits in the cascade" })
    .click();
  const above = page.getByRole("navigation", {
    name: "Above it in the cascade",
  });
  await expect(above.getByRole("link")).toHaveText([
    `JazzWorld ${year}`,
    "Merchant growth",
  ]);

  // Fatima, on the line: her report's KPI, not the Consumer one.
  await actAs(page, "Fatima Zaidi");
  await page.goto(`/cascade/scorecard_line/${line}`);
  const below = table(page, "What links to it");
  await expect(below.getByRole("link", { name: `Tree ${year}` })).toBeVisible();
  await expect(
    below.getByRole("link", { name: `Consumer ${year}` }),
  ).toHaveCount(0);
  await expectNoViolations(page, "a line's tree");

  // Up to the scorecard, which counts what each line has below it.
  await page.getByRole("link", { name: `JazzWorld ${year}` }).click();
  await expect(
    table(page, "What links to it").getByRole("row", {
      name: /Merchant growth/,
    }),
  ).toContainText("1");
});

test("the CPO sees how long entering and agreeing take", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 23);
  await jazzWorld(request, year);

  // Ali enters one through the screen, so it is timed.
  await signInAs(page, "Ali Raza");
  await page.goto(`/?year=${year}`);
  await page.getByRole("link", { name: "Add a KPI" }).click();
  const form = page.getByRole("form", { name: "Add a KPI" });
  await form.getByLabel("KPI", { exact: true }).fill(`Timed ${year}`);
  await form.getByLabel("Links to").selectOption({ label: "Merchant growth" });
  await form.getByLabel("Weight (%)").fill("20");
  await form.getByLabel("Target").fill("400");
  await form.getByRole("button", { name: "Submit to manager" }).click();
  await expect(page.getByTestId("kpi-state")).toBeVisible();

  // Only the CPO is offered the times.
  await page.goto("/team/entry-times");
  await expect(page.getByText("Not part of your role")).toBeVisible();
  await actAs(page, "Bilal Siddiqui");
  await page.goto("/team");
  await page.getByRole("link", { name: "Time to enter a KPI" }).click();
  const times = table(
    page,
    "Median time to enter and to agree a KPI, by month",
  );
  const month = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Karachi",
  }).format(new Date());
  await expect(
    times.getByRole("row", { name: new RegExp(month) }),
  ).toContainText("within 3 minutes");
  await expectNoViolations(page, "entry times");
});
