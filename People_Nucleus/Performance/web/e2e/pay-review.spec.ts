import { expect, test, type APIRequestContext } from "@playwright/test";

import { actAs, expectNoViolations, waitForHydration } from "./helpers";
import {
  benchmarkInForce,
  REWARDS,
  SALARY_REVIEW_YEAR as YEAR,
  tryBonus,
} from "./salary-review-setup";

// Plan R3-4B end to end (F63, F64; A-254 to A-256): with the CPO's option
// approved, Rewards opens the pay review desk; the manager changes one
// person's increase within the limit, with a reason, and submits the sheet;
// the skip-level approves it and the unit CXO is next; the person has no
// Pay review tab before their letter. The year and the benchmark:
// salary-review-setup.ts. The build, the CPO's approval and the
// salary-review window go through the API (screens tested in
// salary-review.spec.ts and settings.spec.ts); the window is put back as it
// was, so the other pay tests find the dev database as they left it.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";
const CPO = "P002";
const REWARDS_REF = "P032";
const MANAGER = "Fatima Zaidi"; // P011: Ali Raza (P012) and P013
const SKIP_LEVEL = "Usman Tariq"; // P010
const UNIT_CXO = "Omar Farooq"; // P004, President, JazzCash
const EMPLOYEE = "Ali Raza"; // P012

type Window = { opens: string; closes: string } | null;

function as(person: string) {
  return { "X-Dev-Person": person, "Idempotency-Key": crypto.randomUUID() };
}

/** A day in Pakistan time, as the window takes it. */
function pakistanDay(offsetDays: number): string {
  const at = Date.now() + (5 * 60 + offsetDays * 24 * 60) * 60 * 1000;
  return new Date(at).toISOString().slice(0, 10);
}

/** Rewards makes a final build; the CPO approves option A of every budget. */
async function approvedMatrix(request: APIRequestContext) {
  const build = await request.post(`${API}/pay/salary-review/${YEAR}/builds`, {
    headers: as(REWARDS_REF),
    data: { mode: "final" },
  });
  expect(build.status(), await build.text()).toBe(201);
  const found = (await build.json()) as {
    matrices: { id: string; option: string }[];
  };
  const options = found.matrices.filter((m) => m.option === "A");
  expect(options.length).toBeGreaterThan(0);
  for (const matrix of options) {
    const approved = await request.post(
      `${API}/pay/salary-review/${YEAR}/matrices/${matrix.id}/approve`,
      { headers: as(CPO), data: {} },
    );
    expect(approved.status(), await approved.text()).toBe(201);
  }
}

/** The CPO sets the salary-review window with a reason; returns what it was. */
async function setWindow(
  request: APIRequestContext,
  value: Window,
  reason: string,
): Promise<Window> {
  const listed = await request.get(`${API}/settings`, {
    headers: { "X-Dev-Person": CPO },
  });
  expect(listed.status(), await listed.text()).toBe(200);
  const rows = (await listed.json()) as {
    key: string;
    value: Window;
    etag: string;
  }[];
  const row = rows.find((r) => r.key === "salary_review_window");
  if (!row) throw new Error("No salary-review window setting");
  const changed = await request.put(`${API}/settings/salary_review_window`, {
    headers: { ...as(CPO), "If-Match": row.etag },
    data: { value, reason },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  return row.value;
}

// What the window was before this run, put back after it, even after a
// timeout (a hook has its own time and its own request context).
let windowBefore: Window | undefined;

test.afterEach(async ({ playwright }) => {
  if (windowBefore === undefined) return;
  const api = await playwright.request.newContext();
  try {
    await setWindow(api, windowBefore, "Back as it was, e2e run");
  } finally {
    windowBefore = undefined;
    await api.dispose();
  }
});

test("Rewards opens the desk; the manager sets an increase within the limit and submits; the skip-level approves", async ({
  page,
  request,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "one run: see salary-review-setup.ts",
  );
  test.slow(); // a benchmark loaded and checked, two accessibility scans
  tryBonus(YEAR);
  await benchmarkInForce(page, testInfo);
  await approvedMatrix(request);
  windowBefore = await setWindow(
    request,
    { opens: pakistanDay(-1), closes: pakistanDay(30) },
    "Pay review, e2e run",
  );
  // Rewards opens the desk: each manager gets their sheet.
  await actAs(page, REWARDS);
  await page.goto(`/pay?tab=pay-review&year=${YEAR}`);
  await expect(
    page.getByRole("navigation", { name: "Pay" }).getByRole("link", {
      name: "Pay review",
    }),
  ).toHaveAttribute("aria-current", "page");
  const open = page.getByRole("button", { name: "Open the pay review desk" });
  await waitForHydration(open);
  await open.click();
  await page.getByRole("button", { name: "Open the desk" }).click();
  await expect(
    page.getByRole("heading", { name: /^Pay review desk \d+$/ }),
  ).toBeVisible();
  await expect(page.getByTestId("pay-review-units")).toBeVisible();
  await expectNoViolations(page, "pay review desk");

  // The manager: their sheet; Ali's increase moved to the top of the
  // range the API gives, with a reason.
  await actAs(page, MANAGER);
  await page.goto(`/pay?tab=pay-review&year=${YEAR}`);
  const sheet = page.getByTestId("pay-review-sheet");
  await expect(
    sheet.getByRole("heading", { name: new RegExp(`^${MANAGER}'s sheet`) }),
  ).toBeVisible();
  await expect(sheet).toContainText("With the manager");
  // Plan R3-4C, slice 2 (A-307 to A-310): the Increment Agent briefs the sheet
  // in plain words; it never names anyone unless a flag says so.
  const briefing = sheet.getByTestId("sheet-briefing");
  await expect(
    briefing.getByRole("heading", { name: "Increment Agent: this sheet" }),
  ).toBeVisible();
  await expect(briefing).toContainText("This sheet has 2 people.");
  await expect(briefing).toContainText("Where it stands: With the manager.");
  await sheet.getByRole("link", { name: EMPLOYEE }).click();
  await expect(page).toHaveURL(/person=P012/);
  const change = page.getByRole("form", {
    name: `Change ${EMPLOYEE}'s increase`,
  });
  const save = change.getByRole("button", { name: "Save" });
  await waitForHydration(save);
  const limit = (await change.getByText(/^Between /).textContent()) ?? "";
  const high = /and ([\d.]+)%/.exec(limit)?.[1];
  expect(high, limit).toBeTruthy();
  await change.getByLabel("Final increase (%)").fill(high ?? "");
  await change.getByLabel("Reason").fill("Led the merchant launch, e2e");
  await save.click();
  await expect(
    sheet.getByRole("row").filter({ hasText: EMPLOYEE }),
  ).toContainText("Changed");
  // The change shows in the next briefing: one recommendation changed.
  await expect(sheet.getByTestId("sheet-briefing")).toContainText(
    "The manager has changed 1 of the recommendations.",
  );
  await expectNoViolations(page, "a manager's sheet");
  await page.getByRole("button", { name: "Submit the sheet" }).click();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(sheet).toContainText(
    `Waiting for the skip-level: ${SKIP_LEVEL}`,
  );

  // The skip-level approves; the unit CXO is next.
  await actAs(page, SKIP_LEVEL);
  await page.goto(`/pay?tab=pay-review&year=${YEAR}`);
  await page
    .getByTestId("pay-review-waiting")
    .getByRole("link", { name: `${MANAGER}'s sheet` })
    .click();
  const approve = page.getByRole("form", { name: "Approve the sheet" });
  const approveButton = approve.getByRole("button", {
    name: "Approve the sheet",
  });
  await waitForHydration(approveButton);
  await approveButton.click();
  await expect(sheet).toContainText(`Waiting for the unit CXO: ${UNIT_CXO}`);

  // Ali has no sheet and no letter yet: no Pay review tab.
  await actAs(page, EMPLOYEE);
  await page.goto("/pay");
  await expect(
    page.getByRole("link", { name: "Pay review", exact: true }),
  ).toHaveCount(0);
});
