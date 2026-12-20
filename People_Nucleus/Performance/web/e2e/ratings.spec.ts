import { execFileSync } from "node:child_process";
import path from "node:path";

import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

import {
  actAs,
  backendPython,
  expectNoViolations,
  mainNav,
  signInAs,
  waitForHydration,
  yearFor,
} from "./helpers";

// Plans R3-2A and R3-2D end to end: ratings (plain BRD section 8; A-189 to
// A-200; the Calibration Authority Matrix, A-313 to A-318). The CPO opens
// the rating window; a manager proposes a rating with a reason code and a
// comment of the setting's length; the person writes their self-reflection
// and hears only that their rating is in progress; someone outside the line
// cannot open it; the head of department and the unit CXO see their counts;
// the HOD changes a rating in the room and the manager answers; the HRBP
// leaves a person out and records long leave.
// Every slot is taken: this shares forecast.spec.ts's year (and the
// commission list of pay-data.spec.ts), which never read a rating and load
// no plan year, so the year loaded here is new after the global setup.

const BACKEND = path.resolve(__dirname, "../../backend");
const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";
const CPO = "Bilal Siddiqui"; // P002
const MANAGER = "Fatima Zaidi"; // P011, Ali's manager
const HOD = "Usman Tariq"; // P010, an L5: Fatima's and Ali's head of department
const ALI = "Ali Raza"; // P012
const CXO = "Omar Farooq"; // P004, JazzCash
const OUTSIDER = "Imran Chaudhry"; // P020, Consumer
const HRBP = "Rabia Anwar"; // P030, JazzCash
const LEFT_OUT = "Hamza Iqbal"; // P014, JazzCash
const REWARDS = "Sadia Javed"; // P032
const COMMITTEE = "Shazia Karim"; // P060, People Committee
// At least `rating_comment_min_chars` (50) characters (A-316).
const PROPOSAL = "Met the merchant targets in every quarter of the year, e2e";
const CHANGE = "Led the wallet launch for the north region all year, e2e";

/** The BRD's 2025 rules and placeholder Manifesto criteria (A-159, A-191). */
function ensurePlanYear(year: number) {
  try {
    execFileSync(
      backendPython(),
      ["-m", "app.platform.stand_in", "load-plan-year", String(year)],
      { cwd: BACKEND, stdio: "pipe" },
    );
  } catch (error) {
    // The other test in this file loaded it first.
    const said = String((error as { stderr?: Buffer }).stderr ?? "");
    if (!said.includes("plan_year_exists")) throw error;
  }
}

/** A day in Pakistan time, as <input type="date"> takes it. */
function pakistanDay(offsetDays: number): string {
  const at = Date.now() + (5 * 60 + offsetDays * 24 * 60) * 60 * 1000;
  return new Date(at).toISOString().slice(0, 10);
}

/** The CPO opens the rating window around today, with a reason (A-192). */
async function openRatingWindow(page: Page) {
  await signInAs(page, CPO);
  await page.goto("/settings");
  await page
    .getByRole("button", { name: "Rating window", exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await waitForHydration(panel.getByRole("button", { name: "Save change" }));
  await panel.getByLabel("Opens").fill(pakistanDay(-1));
  await panel.getByLabel("Closes").fill(pakistanDay(60));
  await panel.getByLabel("Reason").fill("Open for the ratings check");
  await panel.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByTestId("setting-saved")).toBeVisible();
  await page.keyboard.press("Escape");
  // Closing the panel replaces the URL and re-renders the page: a person
  // switcher opened before that settles is swapped out under the click.
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/\/settings$/);
}

/**
 * Everyone in Usman Tariq's department without a proposal gets one, through
 * the API (the screen is tested in the first test), so the department's step
 * opens: it opens once everyone in it has one (A-313). Hamza is left out
 * when the HRBP's test ran first.
 */
async function proposeTheDepartment(request: APIRequestContext, year: number) {
  const proposals: [person: string, manager: string][] = [
    ["P011", "P010"],
    ["P012", "P011"],
    ["P013", "P011"],
    ["P014", "P010"],
  ];
  for (const [person, manager] of proposals) {
    const seen = await request.get(`${API}/ratings/${year}/people/${person}`, {
      headers: { "X-Dev-Person": manager },
    });
    expect(seen.status(), await seen.text()).toBe(200);
    if (((await seen.json()) as { stage: string }).stage !== "not_proposed") {
      continue;
    }
    // Evidence before opinion (plan R3-2D slice 2): the pack first.
    const opened = await request.post(
      `${API}/ratings/${year}/people/${person}/evidence/opened`,
      {
        headers: {
          "X-Dev-Person": manager,
          "Idempotency-Key": crypto.randomUUID(),
        },
      },
    );
    expect(opened.status(), await opened.text()).toBe(201);
    const given = await request.post(
      `${API}/ratings/${year}/people/${person}/versions`,
      {
        headers: {
          "X-Dev-Person": manager,
          "Idempotency-Key": crypto.randomUUID(),
        },
        data: { code: "ME", reason_code: "EVID-KPI", reason: PROPOSAL },
      },
    );
    expect(given.status(), await given.text()).toBe(201);
  }
}

/** The head of department changes Ali to EE, unless the room's test did. */
async function ensureHodChange(request: APIRequestContext, year: number) {
  const seen = await request.get(`${API}/ratings/${year}/people/P012`, {
    headers: { "X-Dev-Person": "P010" },
  });
  expect(seen.status(), await seen.text()).toBe(200);
  if (((await seen.json()) as { code: string | null }).code === "EE") return;
  const changed = await request.post(
    `${API}/ratings/${year}/people/P012/versions`,
    {
      headers: {
        "X-Dev-Person": "P010",
        "Idempotency-Key": crypto.randomUUID(),
      },
      data: { code: "EE", reason_code: "EVID-NEW", reason: CHANGE },
    },
  );
  expect(changed.status(), await changed.text()).toBe(201);
}

/** The proposer opens the evidence pack before the form shows (plan R3-2D
 * slice 2), unless they opened it already. */
async function openThePack(page: Page) {
  const opener = page
    .getByTestId("rating-detail")
    .getByRole("button", { name: "Open the evidence pack" });
  if (await opener.count()) {
    await waitForHydration(opener);
    await opener.click();
  }
}

/** Ali's manager proposes ME, unless an earlier test in this file did. */
async function ensureProposed(page: Page, year: number) {
  await actAs(page, MANAGER);
  await page.goto(`/ratings?tab=people&year=${year}&person=P012`);
  const detail = page.getByTestId("rating-detail");
  if (
    (await detail.getByTestId("rating-stage").textContent()) ===
    "Not proposed yet"
  ) {
    await openThePack(page);
    const give = detail.getByRole("form", { name: "Propose the rating" });
    const propose = give.getByRole("button", { name: "Propose the rating" });
    await waitForHydration(propose);
    await give.getByLabel("ME", { exact: true }).check();
    await give.getByLabel("Evidence: KPI results", { exact: true }).check();
    await give.getByLabel("Comment").fill(PROPOSAL);
    await propose.click();
    await expect(detail.getByTestId("rating-stage")).toHaveText("Proposed");
  }
}

test("a manager proposes with a reason code and a comment; the person sees only that it is in progress @smoke", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 33);
  ensurePlanYear(year);
  await openRatingWindow(page);

  // The manager: their line, Ali not proposed yet.
  await actAs(page, MANAGER);
  await expect(
    mainNav(page).getByRole("link", { name: "Ratings", exact: true }),
  ).toBeVisible();
  await page.goto(`/ratings?tab=people&year=${year}`);
  const table = page.getByRole("table", { name: `Ratings ${year}` });
  await expect(table).toContainText(ALI);
  await expectNoViolations(page, "the ratings of a line");
  await table.getByRole("link", { name: ALI }).click();
  const detail = page.getByTestId("rating-detail");
  await expect(detail.getByTestId("rating-stage")).toHaveText(
    "Not proposed yet",
  );

  // Evidence before opinion (plan R3-2D slice 2): the form shows once the
  // manager has opened the evidence pack.
  await expect(
    detail.getByRole("form", { name: "Propose the rating" }),
  ).toHaveCount(0);
  const opener = detail.getByRole("button", { name: "Open the evidence pack" });
  await waitForHydration(opener);
  await opener.click();

  // A rating needs a reason code and a comment before it is sent; the
  // comment's length is the backend's setting, shown only as a hint.
  const give = detail.getByRole("form", { name: "Propose the rating" });
  const propose = give.getByRole("button", { name: "Propose the rating" });
  await waitForHydration(propose);
  await give.getByLabel("ME", { exact: true }).check();
  await propose.click();
  await expect(give.getByTestId("error-summary")).toBeVisible();
  await give.getByLabel("Evidence: KPI results", { exact: true }).check();
  await give.getByLabel("Comment").fill("Met the targets, e2e");
  await expect(give).toContainText("20 characters; at least 50");
  await propose.click();
  await expect(give).toContainText("At least 50 characters.");
  await give.getByLabel("Comment").fill(PROPOSAL);
  await propose.click();
  await expect(detail.getByTestId("rating-stage")).toHaveText("Proposed");
  await expect(detail.getByTestId("rating-code")).toHaveText("ME");
  const versions = detail.getByRole("list", { name: "Versions" });
  await expect(versions).toContainText(PROPOSAL);
  await expect(versions).toContainText("Evidence: KPI results");
  await expectNoViolations(page, "a person's rating");

  // The person: in progress, no code, no reason.
  await actAs(page, ALI);
  await page.goto(`/ratings?year=${year}`);
  await expect(page.getByTestId("my-stage")).toContainText(
    "Your rating is in progress.",
  );
  await expect(page.getByTestId("my-rating-code")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(PROPOSAL);

  // Someone outside Ali's line cannot open Ali's rating.
  await actAs(page, OUTSIDER);
  await page.goto(`/ratings?tab=people&year=${year}&person=P012`);
  await expect(
    page.getByRole("status").filter({ hasText: "not yours to see" }),
  ).toBeVisible();
});

test("the person writes their self-reflection", async ({ page }, testInfo) => {
  const year = yearFor(testInfo, 33);
  ensurePlanYear(year);
  await openRatingWindow(page);

  await actAs(page, ALI);
  await page.goto(`/ratings?year=${year}`);
  const reflect = page.getByRole("form", { name: "Your self-reflection" });
  const save = reflect.getByRole("button", { name: "Save my self-reflection" });
  await waitForHydration(save);
  for (const n of [1, 2, 3]) {
    await reflect
      .getByRole("group", { name: `Placeholder criterion ${n}: level` })
      .getByLabel("Meets", { exact: true })
      .check();
    await reflect
      .getByLabel(`Placeholder criterion ${n}: comment`)
      .fill(`Worked on criterion ${n}`);
  }
  await save.click();
  await expect(reflect.getByTestId("form-status")).toContainText("Saved.");
  await expectNoViolations(page, "my rating");
});

test("the HRBP leaves a person out with a reason and records long leave", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 33);
  ensurePlanYear(year);
  await signInAs(page, HRBP);
  await page.goto(`/ratings?tab=people&year=${year}&person=P014`);
  const detail = page.getByTestId("rating-detail");
  await expect(
    detail.getByRole("heading", { name: LEFT_OUT, exact: true }),
  ).toBeVisible();

  // Long leave: the kind and both days (A-199).
  await detail.getByText("Record long leave", { exact: true }).click();
  const leave = detail.getByRole("form", { name: "Record long leave" });
  await waitForHydration(
    leave.getByRole("button", { name: "Record the leave" }),
  );
  await leave.getByLabel("Medical", { exact: true }).check();
  await leave.getByLabel("First day").fill(`${year}-03-01`);
  await leave.getByLabel("Last day").fill(`${year}-05-31`);
  await leave.getByRole("button", { name: "Record the leave" }).click();
  await expect(detail).toContainText("Medical");
  await expect(detail).toContainText(`1 Mar ${year} to 31 May ${year}`);

  // Left out of the year, with a reason the record keeps (A-193).
  await detail
    .getByText("Leave out of this year's ratings", { exact: true })
    .click();
  const exclude = detail.getByRole("form", { name: "Leave out of this year" });
  await waitForHydration(
    exclude.getByRole("button", { name: "Leave out of this year" }),
  );
  await exclude.getByLabel("Reason").fill("On a secondment all year, e2e");
  await exclude.getByRole("button", { name: "Leave out of this year" }).click();
  await expect(detail.getByTestId("rating-stage")).toHaveText(
    "Not rated this year",
  );
  await expect(detail).toContainText("On a secondment all year, e2e");
  await expectNoViolations(page, "a person left out");
});

test("the head of department and the unit CXO see their steps in counts, never a name", async ({
  page,
  request,
}, testInfo) => {
  // Plan R3-2D (A-313): the department's step opens once everyone in it has
  // a proposal; the division's waits for every department below it.
  const year = yearFor(testInfo, 33);
  ensurePlanYear(year);
  await openRatingWindow(page);
  await proposeTheDepartment(request, year);

  await actAs(page, HOD);
  await page.goto(`/ratings?tab=cycle&year=${year}`);
  const department = page.getByTestId("cycle-department");
  await expect(department).toContainText("waiting for your approval");
  await expect(department).toContainText("Not approved yet");
  await expect(
    department.getByRole("button", { name: "Approve the department" }),
  ).toBeVisible();
  await expectNoViolations(page, "the department's step");

  // The unit CXO: the unit's counts, never a name; nothing at their step yet.
  await actAs(page, CXO);
  await page.goto(`/ratings?tab=cycle&year=${year}`);
  const unit = page.getByTestId("cycle-unit").filter({ hasText: "JazzCash" });
  await expect(unit).toContainText(
    "with the manager or the head of department",
  );
  await expect(unit).not.toContainText("at division calibration");
  await expect(unit).toContainText("Not approved yet");
  await expect(unit.getByRole("button")).toHaveCount(0);
  await expectNoViolations(page, "the rating cycle");
});

test("the head of department calibrates against the curve, each change with a reason code", async ({
  page,
  request,
}, testInfo) => {
  // Plans R3-2B and R3-2D: the calibration room at the department step
  // (A-313), once everyone in the department has a proposal.
  const year = yearFor(testInfo, 33);
  ensurePlanYear(year);
  await openRatingWindow(page);
  await proposeTheDepartment(request, year);
  const detail = page.getByTestId("rating-detail");

  // The HOD: their department against the curve, too small to be measured.
  await actAs(page, HOD);
  await page.goto(`/ratings?tab=calibration&year=${year}`);
  await expect(
    page.getByRole("heading", { name: `JazzCash, under ${HOD}`, exact: true }),
  ).toBeVisible();
  const me = page.getByTestId("calibration-tile-ME");
  await expect(me).toContainText("100.0%");
  await expect(page.getByRole("main")).toContainText("Too few to measure");
  await expectNoViolations(page, "the calibration room");

  // The ME part of the curve: its people, each look logged by the backend.
  await page.getByRole("button", { name: /^ME: \d people, 100\.0%/ }).click();
  const people = page.getByTestId("calibration-people");
  await expect(people.getByRole("heading", { name: "Rated ME" })).toBeVisible();
  const slider = people.getByRole("slider", { name: `Rating for ${ALI}` });
  await waitForHydration(slider);
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(people).toContainText("ME to EE, not saved");
  await expect(page.getByTestId("calibration-tile-EE")).toContainText(
    "EE, 1 person",
  );
  await expect(page.getByTestId("calibration-preview")).toContainText(
    "with your changes, not saved",
  );

  // A change needs a reason code and a comment before it is sent.
  const bar = page.getByTestId("calibration-save");
  await bar.getByRole("button", { name: "Save 1 change" }).click();
  await expect(bar).toContainText(
    "Every change needs a reason code and a comment.",
  );
  await people
    .getByLabel(`Reason code for ${ALI}'s change`)
    .selectOption("EVID-NEW");
  await people.getByLabel(`Comment on ${ALI}'s change`).fill(CHANGE);
  await bar.getByRole("button", { name: "Save 1 change" }).click();
  await expect(bar).toContainText("Saved 1 change.");
  await expect(page.getByTestId("calibration-tile-EE")).toContainText(
    "EE, 1 person",
  );
  await expectNoViolations(page, "a calibration saved");

  // The HOD's change asks the manager (A-316).
  await page.goto(`/ratings?tab=people&year=${year}&person=P012`);
  await expect(detail.getByTestId("rating-code")).toHaveText("EE");
  await expect(detail.getByRole("list", { name: "Versions" })).toContainText(
    CHANGE,
  );
  await expect(detail.getByTestId("rating-consultation")).toContainText(
    `Waiting for ${MANAGER} on the change to EE.`,
  );
});

test("the manager answers the head of department's change", async ({
  page,
  request,
}, testInfo) => {
  // Plan R3-2D (A-316): the manager is asked; the rating stays as the head
  // of department set it. The change is made through the API when the
  // room's test did not run.
  const year = yearFor(testInfo, 33);
  ensurePlanYear(year);
  await openRatingWindow(page);
  await proposeTheDepartment(request, year);
  await ensureHodChange(request, year);
  const detail = page.getByTestId("rating-detail");

  await actAs(page, MANAGER);
  await page.goto(`/ratings?year=${year}`);
  await expect(page.getByTestId("rating-waiting")).toContainText(
    "A change by the head of department to your team waits for your answer.",
  );
  await page.goto(`/ratings?tab=people&year=${year}&person=P012`);
  const asked = detail.getByTestId("rating-consultation");
  const answer = asked.getByRole("form", {
    name: "Answer the head of department",
  });
  const send = answer.getByRole("button", { name: "Send my answer" });
  await waitForHydration(send);
  await answer.getByLabel("I agree", { exact: true }).check();
  await send.click();
  await expect(asked).toContainText(`${MANAGER} agrees with the change to EE.`);
  await expect(detail.getByTestId("rating-code")).toHaveText("EE");
  await expectNoViolations(page, "the manager's answer");
});

test("the evidence pack flags thin evidence; the head of department closes the flag; Rewards runs the fairness test", async ({
  page,
  request,
}, testInfo) => {
  // Plan R3-2C (A-250 to A-253). The year has no feedback about Ali, so the
  // Calibration Agent flags little confirmed feedback, with its source.
  const year = yearFor(testInfo, 33);
  ensurePlanYear(year);
  await openRatingWindow(page);
  await ensureProposed(page, year);
  const pack = page.getByTestId("evidence-pack");
  await expect(pack).toContainText("0 confirmed feedback items");
  await expect(pack).toContainText("Questions for the meeting");
  await expectNoViolations(page, "the evidence pack");

  // Plan R3-2D slice 2: the flag is a record, closed with one line by whoever
  // holds the rating's stage; with the department proposed, the HOD.
  await proposeTheDepartment(request, year);
  await actAs(page, HOD);
  await page.goto(`/ratings?tab=people&year=${year}&person=P012`);
  const held = page.getByTestId("evidence-pack");
  const open = held.getByRole("list", { name: "Open flags" });
  if (await open.count()) {
    const flag = open
      .getByTestId("flag-record")
      .filter({ hasText: "Little confirmed feedback" });
    const close = flag.getByRole("button", { name: "Close the flag" });
    await waitForHydration(close);
    await flag.getByLabel("Dismissed", { exact: true }).check();
    await flag
      .getByLabel("One line on why")
      .fill("Feedback is given in person.");
    await expectNoViolations(page, "a flag to close");
    await close.click();
  }
  await held.getByText(/^Closed flags \(\d+\)$/).click();
  await expect(held.getByRole("list", { name: "Closed flags" })).toContainText(
    "Dismissed by",
  );

  // Someone with no step in Ali's rating gets no pack.
  await actAs(page, OUTSIDER);
  await page.goto(`/ratings?tab=people&year=${year}&person=P012`);
  await expect(page.getByTestId("evidence-pack")).toHaveCount(0);

  // Rewards runs the four-fifths test on the ratings as they stand.
  await actAs(page, REWARDS);
  await page.goto(`/ratings?tab=fairness&year=${year}`);
  const run = page.getByRole("button", {
    name: "Run it on the ratings as they stand",
  });
  await waitForHydration(run);
  await run.click();
  await expect(
    page.getByRole("status").filter({ hasText: "The fairness test has run." }),
  ).toBeVisible();
  const report = page.getByTestId("fairness-report").first();
  await expect(report).toContainText("On the ratings as they stand: not final");
  await expect(report.getByRole("table").first()).toBeVisible();
  await expectNoViolations(page, "the fairness test");

  // The People Committee reads it and does not run it.
  await actAs(page, COMMITTEE);
  await page.goto(`/ratings?tab=fairness&year=${year}`);
  await expect(page.getByTestId("fairness-report").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Run it/ })).toHaveCount(0);
  await expect(page.getByTestId("fairness-live")).toHaveCount(0);

  // Plan R3-2D slice 3 (A-320): the test as the ratings stand, worked out
  // live and never kept; the CPO sees everyone and each unit. The made-up
  // organisation is smaller than `fairness_min_group` (30), so every group
  // is too small to conclude.
  await actAs(page, CPO);
  await page.goto(`/ratings?tab=fairness&year=${year}`);
  const live = page.getByTestId("fairness-live");
  await expect(
    live.getByRole("navigation", { name: "Whose ratings" }),
  ).toBeVisible();
  await expect(live).toContainText("Everyone:");
  await expect(live).toContainText("Too small to conclude");
  await expectNoViolations(page, "the live fairness test");
  // The HRBP sees their unit only.
  await actAs(page, HRBP);
  await page.goto(`/ratings?tab=fairness&year=${year}`);
  await expect(page.getByTestId("fairness-live")).toContainText("JazzCash");
  await expect(page.getByTestId("fairness-report")).toHaveCount(0);

  // A-319: each stage's time-box on the Cycle tab; late never blocks.
  await actAs(page, CPO);
  await page.goto(`/ratings?tab=cycle&year=${year}`);
  const boxes = page.getByTestId("time-boxes");
  await expect(boxes).toContainText("Proposals");
  await expect(boxes).toContainText("Within its time-box");
  await expectNoViolations(page, "the time-boxes");
});
