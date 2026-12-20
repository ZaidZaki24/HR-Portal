import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

import { actAs, expectNoViolations, signInAs, yearFor } from "./helpers";

// Plan R2-2A end to end: feedback (plain BRD section 6). Ali Raza (P012)
// reports to Fatima Zaidi (P011); Hamza Iqbal (P014), Rabia Anwar (P030) and
// Sadia Javed (P032) are colleagues; Bilal Siddiqui (P002, the CPO) manages
// P030, P031 and P032.
// Setup goes through the API so each test starts known; the dev database
// keeps earlier runs' feedback, so the checks look for this run's text.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";

function as(person: string) {
  return { "X-Dev-Person": person, "Idempotency-Key": crypto.randomUUID() };
}

/**
 * A submitted KPI of Ali's in its own plan year, under a published scorecard.
 * Feedback is append-only, so a KPI with feedback survives the clean-up of the
 * test years (clear-test-years): an earlier run's is reused.
 */
async function aliKpi(request: APIRequestContext, year: number, name: string) {
  const mine = await (
    await request.get(`${API}/perf/kpis?plan_year=${year}`, {
      headers: { "X-Dev-Person": "P012" },
    })
  ).json();
  const earlier = (
    mine.kpis as { id: string; current: { content: { name: string } } }[]
  ).find((k) => k.current.content.name === name);
  if (earlier) return earlier.id;
  const card = await (
    await request.post(`${API}/scorecards`, {
      headers: as("P004"),
      data: {
        plan_year: year,
        type: "SBU",
        owner_unit_ref: "SBU-JAZZCASH",
        name: `JazzCash ${year}`,
      },
    })
  ).json();
  await request.post(`${API}/scorecards/${card.id}/lines`, {
    headers: as("P004"),
    data: { kpi_name: "Merchant growth", weight_percent: "100" },
  });
  const published = await (
    await request.post(`${API}/scorecards/${card.id}/publish`, {
      headers: as("P004"),
    })
  ).json();
  const kpi = await request.post(`${API}/perf/kpis`, {
    headers: as("P012"),
    data: {
      plan_year: year,
      submit: true,
      content: {
        kpi_type: "quant_up",
        name,
        target: "400",
        weight_percent: "20",
        parent: { type: "scorecard_line", id: published.lines[0].id },
      },
    },
  });
  expect(kpi.status()).toBe(201);
  return (await kpi.json()).id as string;
}

async function myList(page: Page, year: number) {
  await page.goto(`/?year=${year}`);
  return page.getByRole("table", { name: "KPIs, check-ins and feedback" });
}

test("the manager gives feedback from a KPI in three taps; a peer can hide their name", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 24);
  const kpiName = `Sign up merchants ${year}`;
  const kpiId = await aliKpi(request, year, kpiName);
  const managerText = `Strong start on the merchant drive ${testInfo.project.name} ${Date.now()}`;
  const peerText = `Helped me close two accounts ${testInfo.project.name} ${Date.now()}`;

  // Fatima, from the KPI: "Give feedback on it", type, send.
  await signInAs(page, "Fatima Zaidi");
  await page.goto(`/kpis/${kpiId}`);
  await page.getByRole("link", { name: "Give feedback on it" }).click();
  const form = page.getByRole("form", { name: "Give feedback" });
  await expect(
    form.getByRole("radio", { name: "Manager feedback" }),
  ).toBeChecked();
  await expect(form.getByLabel("About which KPI")).toHaveValue(kpiId);
  await expectNoViolations(page, "give feedback");
  await form.getByLabel("Your feedback").fill(managerText);
  await form.getByRole("button", { name: "Send feedback" }).click();
  await expect(
    page.getByRole("heading", { name: "Feedback", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(managerText)).toBeVisible();

  // Hamza, a colleague, finds Ali and keeps his name from him.
  await actAs(page, "Hamza Iqbal");
  await page.goto("/feedback/new?q=Ali");
  await page.getByRole("link", { name: "Ali Raza", exact: true }).click();
  const peer = page.getByRole("form", { name: "Give feedback" });
  await expect(peer.getByLabel("Yes, show my name")).toBeChecked();
  await peer.getByLabel("No, keep it from them").check();
  await peer.getByLabel("Your feedback").fill(peerText);
  await peer.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText(peerText)).toBeVisible();

  // Ali sees both in My performance; the peer's name is not shown to him.
  await actAs(page, "Ali Raza");
  // Feedback shows in the plan year it was given in (A-58): this year.
  // (The chips appear only when the list holds both KPIs and feedback.)
  const list = await myList(page, new Date().getFullYear());
  const peerRow = list.getByRole("row").filter({ hasText: peerText });
  await expect(peerRow).toContainText("From Name not shown");
  await expectNoViolations(page, "my performance with feedback");
  await list
    .getByRole("row")
    .filter({ hasText: managerText })
    .getByRole("button", { name: "Manager feedback" })
    .click();
  await expect(page.getByTestId("feedback-text")).toHaveText(managerText);
  await expect(page.getByRole("dialog")).toContainText(
    `on the KPI “${kpiName}”`,
  );
  await page.keyboard.press("Escape");

  // Fatima, as his manager, sees who gave it (A-48).
  await actAs(page, "Fatima Zaidi");
  await page.goto(`/?owner=P012&year=${new Date().getFullYear()}`);
  await expect(
    page.getByRole("row").filter({ hasText: peerText }),
  ).toContainText("From Hamza Iqbal");
});

test("the Feedback Agent suggests a rewrite; the giver uses it or sends as written", async ({
  page,
}, testInfo) => {
  // Plan R2-2C (F32; A-66): the check runs on the first Send and saves nothing.
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const harsh = `Ali is always late with the weekly numbers ${stamp}`;
  const softer = `Ali is often late with the weekly numbers ${stamp}`;

  await signInAs(page, "Fatima Zaidi");
  await page.goto("/feedback/new?about=P012&kind=manager");
  const form = page.getByRole("form", { name: "Give feedback" });
  await form.getByLabel("Your feedback").fill(harsh);
  await form.getByRole("button", { name: "Send feedback" }).click();
  const review = page.getByTestId("tone-review");
  await expect(review).toContainText("“always” is absolute.");
  await expect(page.getByTestId("tone-rewrite")).toHaveText(softer);
  await expectNoViolations(page, "give feedback, tone suggestion");
  await review.getByRole("button", { name: "Use the rewrite" }).click();
  await expect(form.getByLabel("Your feedback")).toHaveValue(softer);
  await form.getByRole("button", { name: "Send as it stands" }).click();
  await expect(
    page.getByRole("heading", { name: "Feedback", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(softer)).toBeVisible();

  // Or ignore it: the giver's own words go as written (section 6).
  const blunt = `Ali never updates the tracker ${stamp}`;
  await page.goto("/feedback/new?about=P012&kind=manager");
  const again = page.getByRole("form", { name: "Give feedback" });
  await again.getByLabel("Your feedback").fill(blunt);
  await again.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByTestId("tone-review")).toBeVisible();
  await again.getByRole("button", { name: "Send as it stands" }).click();
  await expect(page.getByText(blunt)).toBeVisible();
});

test("Ali asks two people on a KPI; one answers and he sees it", async ({
  page,
  request,
}, testInfo) => {
  const year = yearFor(testInfo, 25);
  const kpiName = `Merchant onboarding ${year}`;
  const kpiId = await aliKpi(request, year, kpiName);
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const answer = `Onboarding got faster this month ${stamp}`;
  // The KPI may be an earlier run's (see aliKpi): this run's request is the one with this message.
  const message = `How is the onboarding going? ${stamp}`;

  await signInAs(page, "Ali Raza");
  await page.goto(`/kpis/${kpiId}`);
  await page.getByRole("link", { name: "Ask for feedback" }).click();
  await page.getByRole("searchbox", { name: "Find people to ask" }).fill("ia");
  await page.getByRole("button", { name: "Find" }).click();
  const ask = page.getByRole("form", { name: "Ask for feedback" });
  await ask.getByRole("checkbox", { name: /^Rabia Anwar/ }).check();
  await ask.getByRole("checkbox", { name: /^Sadia Javed/ }).check();
  await ask.getByLabel(/^Message/).fill(message);
  await expectNoViolations(page, "ask for feedback");
  await ask.getByRole("button", { name: "Ask for feedback" }).click();
  const requests = page.getByRole("table", { name: "Requests for feedback" });
  await expect(
    requests.getByRole("row").filter({ hasText: message }),
  ).toContainText("0 of 2 answered");

  // Rabia answers from "Asked of you": the KPI is filled in.
  await actAs(page, "Rabia Anwar");
  await page.goto("/feedback");
  await page
    .getByRole("table", { name: "Feedback you were asked for" })
    .getByRole("row")
    .filter({ hasText: message })
    .getByRole("link", { name: "Answer" })
    .click();
  const form = page.getByRole("form", { name: "Give feedback" });
  await expect(form).toContainText(
    `On the KPI “${kpiName}”, asked by Ali Raza.`,
  );
  await form.getByLabel("Your feedback").fill(answer);
  await form.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText(answer)).toBeVisible();

  await actAs(page, "Ali Raza");
  await page.goto("/feedback?tab=requests");
  await expect(
    page
      .getByRole("table", { name: "Requests for feedback" })
      .getByRole("row")
      .filter({ hasText: message }),
  ).toContainText("1 of 2 answered");
});

test("an upward round set by the CPO: the manager sees answers together at three", async ({
  page,
  request,
}) => {
  // The round covers the whole current half-year (A-46), so runs agree.
  const today = new Date();
  const year = today.getFullYear();
  const h1 = today.getMonth() < 6;
  const key = h1 ? "upward_pulse_h1" : "upward_pulse_h2";
  const window = h1
    ? { opens: `${year}-01-01`, closes: `${year}-06-30` }
    : { opens: `${year}-07-01`, closes: `${year}-12-31` };
  const rows: { key: string; etag: string }[] = await (
    await request.get(`${API}/settings`, {
      headers: { "X-Dev-Person": "P002" },
    })
  ).json();
  const row = rows.find((r) => r.key === key)!;
  const set = await request.put(`${API}/settings/${key}`, {
    headers: { ...as("P002"), "If-Match": row.etag },
    data: { value: window, reason: "Upward round for the browser check" },
  });
  expect(set.status()).toBe(200);

  // Three of the CPO's reports answer (once per round: a repeat run is 409).
  for (const person of ["P030", "P031", "P032"]) {
    const given = await request.post(`${API}/perf/feedback`, {
      headers: as(person),
      data: {
        kind: "upward",
        about: "P002",
        text: `Upward answer from ${person}.`,
      },
    });
    expect([201, 409]).toContain(given.status());
  }

  // One of them sees the round is answered.
  await signInAs(page, "Rabia Anwar");
  await page.goto("/feedback?tab=upward");
  await expect(page.getByText(/You have answered this round/)).toBeVisible();

  // The CPO, as their manager, sees the answers together, without names.
  await actAs(page, "Bilal Siddiqui");
  await page.goto("/feedback?tab=upward");
  await expect(page.getByTestId("upward-status")).toContainText(
    "without names",
  );
  const answers = page.getByRole("list", { name: "Your team's answers" });
  await expect(answers.getByText("Upward answer from P030.")).toBeVisible();
  await expect(answers).not.toContainText("Rabia");
  await expectNoViolations(page, "upward feedback, combined");
});
