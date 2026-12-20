import { expect, test } from "@playwright/test";

import { actAs, expectNoViolations, mainNav, signInAs } from "./helpers";

// The interactive parts of the shell: finding a person, switching from the
// keyboard, opening a person from a list, filter chips and the home duties.

test("the sign-in list filters by search and by group", async ({ page }) => {
  await page.goto("/");
  const options = page.getByRole("option");
  await expect(options).toHaveCount(26);

  await page.getByRole("combobox").fill("hrbp");
  await expect(options).toHaveCount(2);
  await page.getByRole("combobox").fill("nobody by this name");
  await expect(page.getByText("No one matches")).toBeVisible();
  await page.getByRole("combobox").fill("");

  const leadership = page.getByRole("button", { name: /^Leadership/ });
  await leadership.click();
  await expect(leadership).toHaveAttribute("aria-pressed", "true");
  await expect(options).toHaveCount(6);
  await expect(page.getByRole("option", { name: /^Ali Raza/ })).toHaveCount(0);
});

test("Ctrl+K opens the command palette, which can act as someone", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "keyboard shortcut");
  await signInAs(page, "Ali Raza");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette.getByRole("listbox")).toBeVisible();
  await page.keyboard.type("Usman");
  await expect(
    palette.getByRole("option", { name: /^Act as Usman Tariq/ }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("person-switcher")).toContainText(
    "Usman Tariq",
  );
  await expect(mainNav(page).getByRole("link", { name: "Team" })).toBeVisible();
});

test("the palette goes to the person's own destinations only", async ({
  page,
}) => {
  await signInAs(page, "Ali Raza");
  await page.getByRole("button", { name: /Search or jump to/ }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("settings");
  await expect(palette.getByText("Nothing matches")).toBeVisible();
  await palette.getByRole("combobox").fill("organisation");
  await palette.getByRole("option", { name: /^Organisation/ }).click();
  await expect(page).toHaveURL(/\/organisation$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Organisation" }),
  ).toBeVisible();
});

test("the app starts dark; the toggle switches to light and remembers it", async ({
  page,
}, testInfo) => {
  // Phones switch theme from the palette; the button is desktop and tablet.
  test.skip(testInfo.project.name === "phone", "toggle hidden on phones");
  await signInAs(page, "Ali Raza");
  const html = page.locator("html");
  // Dark until the person chooses otherwise (A-83).
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByTestId("theme-toggle").first().click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
  // The other specs check every screen in dark; this one checks home in light.
  await expectNoViolations(page, "home in light");
  await page.getByTestId("theme-toggle").first().click();
  await expect(html).toHaveAttribute("data-theme", "dark");
});

test("opening a person shows their roles and lets you act as them", async ({
  page,
}) => {
  await signInAs(page, "Usman Tariq");
  await page.goto("/dev/access");
  await page.getByRole("button", { name: "Fatima Zaidi" }).click();

  const panel = page.getByRole("dialog");
  await expect(
    panel.getByRole("heading", { name: "Fatima Zaidi" }),
  ).toBeVisible();
  await expect(panel.getByText("Line manager", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Act as Fatima Zaidi" }).click();

  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("person-switcher")).toContainText(
    "Fatima Zaidi",
  );
  await expect(page.getByTestId("goals-scope")).toHaveText("3 people");
});

test("the panel closes with Escape and returns focus", async ({ page }) => {
  await signInAs(page, "Usman Tariq");
  await page.goto("/dev/access");
  const name = page.getByRole("button", { name: "Ali Raza" });
  await name.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(name).toBeFocused();
});

test("unit chips filter the list", async ({ page }) => {
  await signInAs(page, "Ayesha Rahman");
  await page.goto("/dev/access");
  await page.getByRole("button", { name: /^Jazz Mobile \(Consumer\)/ }).click();
  await expect(page.getByText("6 of 26 rows")).toBeVisible();
  await page.getByRole("button", { name: /^All/ }).click();
  await expect(page.getByText("26 rows", { exact: true })).toBeVisible();
});

test("home lists what each role does, linked to where it happens", async ({
  page,
}) => {
  await signInAs(page, "Ali Raza");
  const duties = page.getByRole("region", {
    name: "Your part in goal setting",
  });
  await expect(duties.getByRole("link")).toHaveCount(1);

  await actAs(page, "Fatima Zaidi");
  await duties
    .getByRole("link", { name: /Agree your direct reports' KPIs/ })
    .click();
  await expect(page).toHaveURL(/\/team$/);
});
