import { expect, test } from "@playwright/test";

import { actAs, mainNav, signInAs, visibleGoalOwners } from "./helpers";

// End to end on the made-up organisation (backend/app/platform/stand_in):
// browser -> web app -> backend -> access rules -> database.

test("asks who to act as before showing anything @smoke", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Choose who to act as" }),
  ).toBeVisible();
  await expect(mainNav(page)).toHaveCount(0);
});

test("an employee gets their own performance, not Team or Settings", async ({
  page,
}) => {
  await signInAs(page, "Ali Raza");
  const nav = mainNav(page);
  await expect(nav.getByRole("link", { name: "My performance" })).toBeVisible();
  // Scorecards shows only once a card exists (A-240), which depends on what
  // other specs have made in this run; test_scorecard_chain.py covers it.
  await expect(nav.getByRole("link", { name: "Team" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "My performance" }),
  ).toBeVisible();

  expect(await visibleGoalOwners(page)).toEqual(["Ali Raza"]);
});

test("an employee opening Team directly is told it is not their role", async ({
  page,
}) => {
  await signInAs(page, "Ali Raza");
  await page.goto("/team");
  await expect(page.getByText("Not part of your role")).toBeVisible();
});

test("a line manager sees Team and exactly their line @smoke", async ({
  page,
}) => {
  await signInAs(page, "Fatima Zaidi");
  await expect(mainNav(page).getByRole("link", { name: "Team" })).toBeVisible();

  expect(await visibleGoalOwners(page)).toEqual(
    ["Ali Raza", "Fatima Zaidi", "زینب حسین"].sort(),
  );
  await expect(page.getByTestId("scorecards-scope")).toHaveText(
    "JazzWorld, JazzCash",
  );
});

test("an HRBP sees the unit they cover, not other units", async ({ page }) => {
  await signInAs(page, "Rabia Anwar");
  const owners = await visibleGoalOwners(page);
  expect(owners).toContain("Omar Farooq"); // President of the JazzCash unit they cover
  expect(owners).toContain("Rabia Anwar"); // own
  expect(owners).not.toContain("Imran Chaudhry"); // Consumer, another HRBP's unit
  await expect(page.getByTestId("goals-scope")).toHaveText("9 people");
});

test("the CEO sees everyone; only the CPO gets Settings @smoke", async ({
  page,
}) => {
  await signInAs(page, "Ayesha Rahman");
  await page.goto("/dev/access");
  await expect(page.getByTestId("goals-scope")).toHaveText("Everyone's goals");
  await expect(page.getByTestId("scorecards-scope")).toHaveText(
    "All scorecards",
  );
  await expect(
    mainNav(page).getByRole("link", { name: "Settings" }),
  ).toHaveCount(0);

  await actAs(page, "Bilal Siddiqui");
  await expect(
    mainNav(page).getByRole("link", { name: "Settings" }),
  ).toBeVisible();
});

test("switching person changes what the same page shows", async ({ page }) => {
  await signInAs(page, "Usman Tariq");
  await page.goto("/dev/access");
  await expect(page.getByTestId("goals-scope")).toHaveText("5 people");
  await actAs(page, "Ali Raza");
  await expect(page.getByTestId("goals-scope")).toHaveText("1 person");
});

test("the shared table searches and sorts", async ({ page }) => {
  await signInAs(page, "Ayesha Rahman");
  await page.goto("/dev/access");
  await expect(page.getByText("26 rows")).toBeVisible();

  await page.getByLabel("Search people").fill("zain");
  await expect(page.getByText("1 of 26 rows")).toBeVisible();
  await page.getByLabel("Search people").fill("nobody by this name");
  await expect(page.getByText("Nothing matches your search.")).toBeVisible();
  await page.getByLabel("Search people").fill("");

  const nameHeader = page.getByRole("columnheader", { name: "Name" });
  await nameHeader.getByRole("button").click();
  await expect(nameHeader).toHaveAttribute("aria-sort", /ascending|descending/);
});

test("phone layout has a bottom tab bar and no sideways scroll", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "phone only");
  await signInAs(page, "Fatima Zaidi");
  for (const path of ["/", "/team", "/dev/access"]) {
    await page.goto(path);
    const nav = mainNav(page);
    await expect(nav).toBeVisible();
    const box = await nav.boundingBox();
    const viewport = page.viewportSize();
    expect(box && viewport && box.y + box.height).toBeCloseTo(
      viewport!.height,
      -1,
    );
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `sideways scroll on ${path}`).toBeLessThanOrEqual(0);
  }
});
