import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

import { expectNoViolations, mainNav, signInAs, yearFor } from "./helpers";

// The voice assistant (A-86, A-87) in text mode: the browser tests run without
// ElevenLabs, so the same brain answers in text with the backend's written-rules
// stand-in. It acts only as the signed-in person, opens pages and forms, and
// never saves anything. Fatima Zaidi manages Ali Raza and Zainab.

const API = process.env.E2E_API ?? "http://localhost:8000/api/v1";

/** The CPO puts the Goal Agent on for JazzCash, so the hand-off test starts known. */
async function goalAgentOn(request: APIRequestContext) {
  const cpo = { "X-Dev-Person": "P002" };
  const rows: { key: string; scope_ref: string | null; etag: string }[] =
    await (await request.get(`${API}/settings`, { headers: cpo })).json();
  for (const [key, scope] of [
    ["agent_enabled_everywhere.goal", null],
    ["agent_enabled.goal", "JAZZCASH"],
  ] as const) {
    const row = rows.find((r) => r.key === key && r.scope_ref === scope)!;
    const changed = await request.put(`${API}/settings/${key}`, {
      headers: {
        ...cpo,
        "If-Match": row.etag,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data: { value: true, scope_ref: scope, reason: "Voice browser check" },
    });
    expect(changed.status()).toBe(200);
  }
}

async function openDock(page: Page) {
  await page.getByRole("button", { name: "Talk to the portal" }).click();
  const dock = page.getByRole("region", { name: "Voice assistant" });
  await expect(dock.getByText(/^Hi Fatima|^Hi Ali|^Hi /)).toBeVisible();
  return dock;
}

async function ask(page: Page, text: string) {
  const dock = page.getByRole("region", { name: "Voice assistant" });
  await dock.getByLabel("Ask the assistant").fill(text);
  await dock.getByRole("button", { name: "Send" }).click();
  return dock;
}

test("a manager asks about a report and the graph opens on them", async ({
  page,
}) => {
  test.slow(); // an accessibility scan
  await signInAs(page, "Fatima Zaidi");
  const dock = await openDock(page);
  await expectNoViolations(page, "voice dock");

  await ask(page, "How is Ali Raza doing?");
  await expect(
    dock
      .getByRole("listitem")
      .filter({ hasText: /Ali Raza has .* weight under your goals/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/organisation\?view=people&person=P012/);
  await expect(
    page.getByRole("complementary", {
      name: "How Ali Raza's goals link to yours",
    }),
  ).toBeVisible();
});

test("pay, ratings and approvals are never done by voice @smoke", async ({
  page,
}) => {
  await signInAs(page, "Fatima Zaidi");
  const dock = await openDock(page);
  await ask(page, "Increase Ali's salary"); // a bonus is read, as on screen (A-212)
  await expect(
    dock.getByRole("listitem").filter({ hasText: "I never change them" }),
  ).toBeVisible();
  await ask(page, "Approve all of them");
  await expect(
    dock.getByRole("listitem").filter({ hasText: "never in bulk" }),
  ).toBeVisible();
});

test("a spoken goal opens Add a KPI and the Goal Agent drafts it, unsaved", async ({
  page,
  request,
}) => {
  await goalAgentOn(request);
  await signInAs(page, "Ali Raza");
  await openDock(page);
  await ask(page, "Draft a KPI to sign 400 new merchants in Multan by June");
  await expect(page).toHaveURL(/\/kpis\/new\?.*words=/);
  await expect(
    page.getByRole("form", { name: "Goal Agent" }).getByRole("textbox"),
  ).toHaveValue("sign 400 new merchants in Multan by June");
  await expect(page.getByTestId("goal-draft")).toBeVisible();
});

test("a manager agrees a KPI by voice only through a card she taps @smoke", async ({
  page,
  request,
}, testInfo) => {
  test.slow(); // API set-up
  const year = yearFor(testInfo, 26);
  const name = `Visit merchants in Sialkot ${year}`;
  const call = async (person: string, path: string, data: unknown) => {
    const response = await request.post(`${API}${path}`, {
      headers: {
        "X-Dev-Person": person,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const card = await call("P001", "/scorecards", {
    plan_year: year,
    type: "JW",
    name: `JazzWorld ${year}`,
  });
  await call("P001", `/scorecards/${card.id}/lines`, {
    kpi_name: "Merchant growth",
    weight_percent: "100",
  });
  const published = await call("P001", `/scorecards/${card.id}/publish`, {});
  const kpi = await call("P012", "/perf/kpis", {
    plan_year: year,
    submit: true,
    content: {
      kpi_type: "quant_up",
      name,
      target: "40",
      weight_percent: "10",
      parent: { type: "scorecard_line", id: published.lines[0].id },
    },
  });

  await signInAs(page, "Fatima Zaidi");
  const dock = await openDock(page);
  await ask(page, `Agree ${name}`);
  const confirm = dock.getByRole("group", { name: "Agree Ali Raza's KPI" });
  await expect(confirm).toContainText(name);
  await expect(page).toHaveURL(new RegExp(`/kpis/${kpi.id}`));
  // Nothing is saved until the tap.
  await expect(page.getByTestId("kpi-state")).toHaveText(
    "Waiting for agreement",
  );
  await confirm.getByRole("button", { name: "Agree" }).click();
  await expect(confirm.getByRole("status")).toHaveText("Agree: done.");
  await expect(page.getByTestId("kpi-state")).toHaveText("Active");
});

test("opening Alex blurs the page away and freezes it; Esc gives it back", async ({
  page,
}) => {
  await signInAs(page, "Fatima Zaidi");
  const stage = page.locator(".voice-stage-bg");
  await expect(stage).toHaveAttribute("data-on", "false");
  await expect(mainNav(page)).toBeVisible();

  await openDock(page);
  // Only the conversation is there: the page behind cannot be reached.
  await expect(stage).toHaveAttribute("data-on", "true");
  const frozen = () =>
    mainNav(page).evaluate((nav) => nav.closest("[inert]") !== null);
  await expect.poll(frozen).toBe(true);
  // Tabbing cannot reach the page behind: focus stays within the assistant.
  await expect(page.locator("#voice-text-stage")).toBeFocused();
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(
      () => document.activeElement?.closest("[data-voice]") !== null,
    ),
  ).toBe(true);

  await page.keyboard.press("Escape");
  await expect(stage).toHaveAttribute("data-on", "false");
  await expect.poll(frozen).toBe(false);
  await expect(mainNav(page)).toBeVisible();
  // Still there, by the dock, ready for the next thing.
  await expect(
    page.getByRole("region", { name: "Voice assistant" }),
  ).toBeVisible();
});

test("Alex can be swapped for the other character, and it is remembered", async ({
  page,
}) => {
  await signInAs(page, "Fatima Zaidi");
  await openDock(page);
  await page.getByRole("radio", { name: "Specs" }).click();
  await expect(page.getByRole("radio", { name: "Specs" })).toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Talk to the portal" }).click();
  await expect(page.getByRole("radio", { name: "Specs" })).toBeChecked();
  await page.getByRole("radio", { name: "Alex" }).click();
});

test("closing it gives the page back and removes the dock", async ({
  page,
}) => {
  await signInAs(page, "Fatima Zaidi");
  await openDock(page);
  await page.getByRole("button", { name: "Close" }).first().click();
  await expect(
    page.getByRole("region", { name: "Voice assistant" }),
  ).toHaveCount(0);
  await expect(mainNav(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Talk to the portal" }),
  ).toBeVisible();
});

test("starting a scorecard by voice is a card the CEO taps, and only then it exists", async ({
  page,
}, testInfo) => {
  test.slow(); // two page loads and a card
  const year = yearFor(testInfo, 27);
  await signInAs(page, "Ayesha Rahman");
  await page.goto(`/scorecards?year=${year}`);
  await expect(page.getByText(`No scorecards for ${year} yet`)).toBeVisible();

  const dock = await openDock(page);
  await ask(page, "Start our scorecard");
  const confirm = dock.getByRole("group", { name: "Start a scorecard" });
  await expect(confirm).toContainText(`JazzWorld ${year}`);
  // Nothing exists yet.
  await expect(page.getByText(`No scorecards for ${year} yet`)).toBeVisible();

  await confirm.getByRole("button", { name: "Create" }).click();
  await expect(confirm.getByRole("status")).toHaveText("Create: done.");
  await page.goto(`/scorecards?year=${year}`);
  await expect(page.getByText(`JazzWorld ${year}`).first()).toBeVisible();
});
