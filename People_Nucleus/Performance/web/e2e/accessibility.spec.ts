import { expect, test } from "@playwright/test";

import { expectNoViolations, signInAs } from "./helpers";

test("the person chooser is accessible", async ({ page }) => {
  await page.goto("/");
  await expectNoViolations(page, "choose a person");
});

test("every main screen is accessible @smoke", async ({ page }) => {
  await signInAs(page, "Bilal Siddiqui"); // CPO: sees every destination
  for (const path of [
    "/",
    "/team",
    "/scorecards",
    "/settings",
    "/notifications",
    "/dev/access",
    "/dev/forms",
    "/status",
  ]) {
    await page.goto(path);
    await expectNoViolations(page, path);
  }
});

test("choosing a person works by keyboard alone", async ({ page }) => {
  await page.goto("/");
  // The search box has focus on arrival: type, move, choose.
  await page.keyboard.type("hrbp");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("person-switcher")).toContainText(
    "Faisal Mehmood",
  );
});

test("the open switcher and the person panel are accessible", async ({
  page,
}) => {
  await signInAs(page, "Ayesha Rahman");
  await page.getByTestId("person-switcher").click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await expectNoViolations(page, "open person switcher");
  await page.keyboard.press("Escape");

  await page.goto("/dev/access");
  await page.getByRole("button", { name: "Ali Raza" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoViolations(page, "person panel");
});

test("a form showing its errors is accessible", async ({ page }) => {
  await signInAs(page, "Ali Raza");
  await page.goto("/dev/forms");
  await page.getByRole("button", { name: "Check answers" }).click();
  await expect(page.getByTestId("error-summary")).toBeFocused();
  await expectNoViolations(page, "form with errors");
});

test("the settings panel and its form are accessible", async ({ page }) => {
  await signInAs(page, "Bilal Siddiqui");
  await page.goto("/settings?open=goal_setting_window");
  const panel = page.getByRole("dialog");
  await expect(
    panel.getByRole("heading", { name: "Goal-setting window" }),
  ).toBeVisible();
  await expectNoViolations(page, "settings panel");
  await panel.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByTestId("error-summary")).toBeFocused();
  await expectNoViolations(page, "settings panel with errors");
});

test("notifications with rows are accessible", async ({ page }) => {
  await signInAs(page, "Rabia Anwar");
  await page.goto("/dev/access");
  await page
    .getByRole("button", { name: "Send me a sample notification" })
    .click();
  await page.goto("/notifications");
  await expect(
    page.getByRole("row", { name: /Sample reminder/ }).first(),
  ).toBeVisible();
  await expectNoViolations(page, "notifications");
});
