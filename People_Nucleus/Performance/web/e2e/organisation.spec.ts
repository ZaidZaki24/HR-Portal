import { expect, test, type APIRequestContext } from "@playwright/test";

import { actAs, expectNoViolations, signInAs, yearFor } from "./helpers";

// The organisation graph (A-78) end to end: role views stay intact, so each
// person sees only what the API returns to them. Data is set up through the
// backend's API in plan years from 2030 on. Fatima Zaidi manages Ali Raza
// and Zainab; Usman Tariq manages Fatima. The alignment view (A-84, A-85):
// a manager's people's goals against hers, with progress.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";

async function call(
  request: APIRequestContext,
  person: string,
  method: "GET" | "POST" | "PUT",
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

/** A published JazzWorld scorecard; KPIs from Ali and Zainab on one line. */
async function cascade(request: APIRequestContext, year: number) {
  const card = await call(request, "P001", "POST", "/scorecards", {
    plan_year: year,
    type: "JW",
    name: `JazzWorld ${year}`,
  });
  await call(request, "P001", "POST", `/scorecards/${card.id}/lines`, {
    kpi_name: "Merchant growth",
    weight_percent: "100",
  });
  const published = await call(
    request,
    "P001",
    "POST",
    `/scorecards/${card.id}/publish`,
  );
  const line = published.lines[0].id as string;
  for (const [person, name] of [
    ["P012", `Ali's merchants ${year}`],
    ["P013", `Zainab's merchants ${year}`],
  ]) {
    await call(request, person, "POST", "/perf/kpis", {
      plan_year: year,
      submit: true,
      content: {
        kpi_type: "quant_up",
        name,
        target: "400",
        weight_percent: "20",
        parent: { type: "scorecard_line", id: line },
      },
    });
  }
  return { card: published.id as string, line };
}

function graph(page: import("@playwright/test").Page) {
  return page.getByRole("group", { name: /Goals cascade|Reporting lines/ });
}

test("an employee lands on their own line of sight, and only theirs", async ({
  page,
  request,
}, testInfo) => {
  test.slow(); // API set-up and an accessibility scan
  const year = yearFor(testInfo, 7);
  await cascade(request, year);

  await signInAs(page, "Ali Raza");
  await page.goto(`/organisation?year=${year}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Organisation" }),
  ).toBeVisible();
  const cards = graph(page);
  await expect(
    cards.getByRole("button", { name: `JazzWorld: Plan year ${year}` }),
  ).toBeVisible();
  // The branch to his own KPI is already open.
  await expect(
    cards.getByRole("button", { name: new RegExp(`Ali's merchants ${year}`) }),
  ).toBeVisible();
  // A colleague's KPI on the same line is not his to see.
  await expect(
    cards.getByRole("button", {
      name: new RegExp(`Zainab's merchants ${year}`),
    }),
  ).toHaveCount(0);
  await expectNoViolations(page, "goals graph");
});

test("a line manager opens a line and sees each of their people's KPIs", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 8);
  await cascade(request, year);

  await signInAs(page, "Fatima Zaidi");
  await page.goto(`/organisation?year=${year}`);
  const cards = graph(page);
  await cards
    .getByRole("button", { name: `Open JazzWorld ${year}`, exact: true })
    .click();
  await cards
    .getByRole("button", { name: "Open Merchant growth", exact: true })
    .click();
  for (const name of [
    `Ali's merchants ${year}`,
    `Zainab's merchants ${year}`,
  ]) {
    await expect(
      cards.getByRole("button", { name: new RegExp(name) }),
    ).toBeVisible();
  }

  // The card's details, with the way to its own page.
  await cards
    .getByRole("button", { name: new RegExp(`Ali's merchants ${year}`) })
    .click();
  const details = page.getByRole("complementary", { name: "Details" });
  await expect(details).toContainText("Ali Raza");
  await expect(details).toContainText("Waiting for agreement");
  await details.getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/\/kpis\//);
});

test("the people view shows reporting lines within the person's reach", async ({
  page,
}) => {
  test.slow(); // two people and an accessibility scan
  await signInAs(page, "Fatima Zaidi");
  await page.goto("/organisation?view=people");
  const lines = graph(page);
  await expect(
    lines.getByRole("button", { name: /^You: Fatima Zaidi/ }),
  ).toBeVisible();
  await expect(
    lines.getByRole("button", { name: /^Your manager: Usman Tariq/ }),
  ).toBeVisible();
  await expect(lines.getByRole("button", { name: /Ali Raza/ })).toBeVisible();
  await expect(lines.getByRole("button", { name: /زینب حسین/ })).toBeVisible();
  await expectNoViolations(page, "people graph");

  // An employee has no team: themselves and the line above them only.
  await actAs(page, "Ali Raza");
  await page.goto("/organisation?view=people");
  await expect(
    lines.getByRole("button", { name: /^You: Ali Raza/ }),
  ).toBeVisible();
  await expect(
    lines.getByRole("button", { name: /^Your manager: Fatima Zaidi/ }),
  ).toBeVisible();
  await expect(lines.getByRole("button", { name: /زینب حسین/ })).toHaveCount(0);
});

test("the cascade list opens the graph on the same node", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 9);
  const { line } = await cascade(request, year);

  await signInAs(page, "Fatima Zaidi");
  await page.goto(`/cascade/scorecard_line/${line}`);
  await page.getByRole("link", { name: "See it in the graph" }).click();
  await expect(page).toHaveURL(/\/organisation\?focus=scorecard_line:/);
  const details = page.getByRole("complementary", { name: "Details" });
  await expect(details).toContainText("Merchant growth");
  await expect(
    graph(page).getByRole("button", {
      name: new RegExp(`Zainab's merchants ${year}`),
    }),
  ).toBeVisible();
});

test("a manager clicks one of her people and sees their goals against hers", async ({
  page,
  request,
}, testInfo) => {
  test.slow(); // API set-up and an accessibility scan
  const year = yearFor(testInfo, 10);
  const { line } = await cascade(request, year);
  // Fatima's own KPI on the same line, agreed by her manager.
  const own = await call(request, "P011", "POST", "/perf/kpis", {
    plan_year: year,
    submit: true,
    content: {
      kpi_type: "quant_up",
      name: `Fatima's merchants ${year}`,
      target: "1000",
      weight_percent: "30",
      parent: { type: "scorecard_line", id: line },
    },
  });
  await call(request, "P010", "POST", `/perf/kpis/${own.id}/agree`, {});
  // Ali's KPI agreed, with a month of progress: 300 of 400.
  const mine = await call(
    request,
    "P012",
    "GET",
    `/perf/kpis?plan_year=${year}`,
  );
  const ali = mine.kpis[0].id as string;
  await call(request, "P011", "POST", `/perf/kpis/${ali}/agree`, {});
  await call(
    request,
    "P012",
    "PUT",
    `/perf/kpis/${ali}/progress/${year}-01-01`,
    {
      confidence: "on_track",
      actual: "300",
    },
  );

  await signInAs(page, "Fatima Zaidi");
  await page.goto(`/organisation?view=people&year=${year}`);
  await graph(page)
    .getByRole("button", { name: /Ali Raza/ })
    .click();
  const panel = page.getByRole("complementary", {
    name: "How Ali Raza's goals link to yours",
  });
  await expect(panel).toContainText(
    "20% of Ali Raza's weight sits under your goals",
  );
  await expect(
    panel.getByRole("img", { name: "Progress: 75.0% of target" }),
  ).toBeVisible();
  await expect(panel).toContainText(
    `Serves your KPI Fatima's merchants ${year}.`,
  );
  await expectNoViolations(page, "alignment view");
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);

  // An employee has nobody below them to open: their own card shows details.
  await actAs(page, "Ali Raza");
  await page.goto(`/organisation?view=people&year=${year}`);
  await graph(page)
    .getByRole("button", { name: /^You: Ali Raza/ })
    .click();
  const details = page.getByRole("complementary", { name: "Details" });
  await expect(details).toContainText("Ali Raza");
  await expect(
    page.getByRole("complementary", { name: /goals link to yours/ }),
  ).toHaveCount(0);
});
