import { expect, test, type Page } from "@playwright/test";

import { signInAs } from "./helpers";

// The shared form pattern on the dev form check (backend: POST /dev/form-check).
// The browser checks the fixed rules (required, format, length, choices) and
// sends nothing if one fails; the backend checks every answer again, and its
// rule errors (here, weight 5–40%) appear in the same way.

async function openForm(page: Page) {
  await signInAs(page, "Ali Raza");
  await page.goto("/dev/forms");
  await expect(page.getByRole("heading", { name: "Form check" })).toBeVisible();
}

async function fillGoodAnswers(page: Page) {
  await page.getByLabel("Name").fill("Grow JazzCash active wallets");
  await page.getByLabel("Higher is better").check();
  await page.getByLabel("Target").fill("12.5");
  await page.getByLabel("Weight (%)").fill("25");
  await page.getByLabel("Reason").fill("First draft for 2027");
}

function submit(page: Page) {
  return page.getByRole("button", { name: "Check answers" }).click();
}

/** Counts the form's Server Action calls (POSTs to the page) from now on. */
function countSubmissions(page: Page) {
  const count = { sent: 0 };
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/dev/forms")) {
      count.sent += 1;
    }
  });
  return count;
}

test("an empty form lists what is missing and moves focus there", async ({
  page,
}) => {
  await openForm(page);
  const submissions = countSubmissions(page);
  await submit(page);

  const summary = page.getByTestId("error-summary");
  await expect(summary).toBeFocused();
  await expect(summary).toContainText("Some answers need changing.");
  for (const line of [
    "Name: Required.",
    "Type: Required.",
    "Weight (%): Required.",
    "Reason: Required.",
  ]) {
    await expect(summary.getByRole("link", { name: line })).toBeVisible();
  }
  // Optional fields are not reported.
  await expect(summary).not.toContainText("Target");

  const name = page.getByLabel("Name");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription(/Required\./);
  await expect(page.getByLabel("Target")).not.toHaveAttribute("aria-invalid");
  // Caught in the browser: nothing was sent.
  expect(submissions.sent).toBe(0);
});

test("a summary link takes focus to its field", async ({ page }) => {
  await openForm(page);
  await submit(page);
  await page.getByRole("link", { name: "Reason: Required." }).click();
  await expect(page.getByLabel("Reason")).toBeFocused();
  await page.getByRole("link", { name: "Type: Required." }).click();
  await expect(page.getByLabel("Higher is better")).toBeFocused();
});

test("a backend rule error shows beside its field and every answer is kept", async ({
  page,
}) => {
  await openForm(page);
  await fillGoodAnswers(page);
  await page.getByLabel("Weight (%)").fill("45");
  const submissions = countSubmissions(page);
  await submit(page);

  await expect(
    page.getByRole("link", {
      name: "Weight (%): Weight must be between 5% and 40%.",
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Weight (%)")).toHaveAccessibleDescription(
    /Weight must be between 5% and 40%\./,
  );
  await expect(page.getByLabel("Name")).toHaveValue(
    "Grow JazzCash active wallets",
  );
  await expect(page.getByLabel("Higher is better")).toBeChecked();
  await expect(page.getByLabel("Weight (%)")).toHaveValue("45");
  await expect(page.getByLabel("Reason")).toHaveValue("First draft for 2027");
  // The limit is checked by the backend only (limits will be run-time settings).
  expect(submissions.sent).toBe(1);
  await expect(page.getByTestId("error-summary")).toBeFocused();
});

test("a malformed number is caught before sending", async ({ page }) => {
  await openForm(page);
  await fillGoodAnswers(page);
  await page.getByLabel("Target").fill("lots");
  const submissions = countSubmissions(page);
  await submit(page);
  await expect(
    page.getByRole("link", { name: "Target: Enter a number." }),
  ).toBeVisible();
  await expect(page.getByTestId("error-summary")).toBeFocused();
  await expect(page.getByTestId("error-summary")).toContainText(
    "Some answers need changing.",
  );
  expect(submissions.sent).toBe(0);
});

test("a number in Urdu digits passes the browser check", async ({ page }) => {
  await openForm(page);
  await fillGoodAnswers(page);
  await page.getByLabel("Weight (%)").fill("۲۵");
  await submit(page);
  await expect(page.getByTestId("form-status")).toHaveText(
    "The backend accepted these answers. Nothing was saved.",
  );
});

test("fixing a browser error and resending reaches the backend", async ({
  page,
}) => {
  await openForm(page);
  await fillGoodAnswers(page);
  await page.getByLabel("Name").fill("   ");
  await submit(page);
  await expect(
    page.getByRole("link", { name: "Name: Required." }),
  ).toBeVisible();

  await page.getByLabel("Name").fill("Grow JazzCash active wallets");
  await page.getByLabel("Weight (%)").fill("45");
  await submit(page);
  // Now the backend's error, and the browser's is gone.
  await expect(
    page.getByRole("link", {
      name: "Weight (%): Weight must be between 5% and 40%.",
    }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Name: Required." })).toHaveCount(
    0,
  );
  await expect(page.getByLabel("Name")).not.toHaveAttribute("aria-invalid");
});

test("good answers are accepted and the errors clear", async ({ page }) => {
  await openForm(page);
  await submit(page); // first with errors
  await expect(page.getByTestId("error-summary")).toBeVisible();

  await fillGoodAnswers(page);
  await page.getByLabel("Name").fill("زیادہ صارفین"); // Urdu survives the round trip
  await submit(page);

  await expect(page.getByTestId("form-status")).toHaveText(
    "The backend accepted these answers. Nothing was saved.",
  );
  await expect(page.getByTestId("error-summary")).toHaveCount(0);
  await expect(page.getByLabel("Name")).not.toHaveAttribute("aria-invalid");
  await expect(page.getByLabel("Name")).toHaveValue("زیادہ صارفین");
});

test("the form fits a phone screen without sideways scrolling", async ({
  page,
}) => {
  await openForm(page);
  await submit(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the form check is linked from the access check", async ({ page }) => {
  await signInAs(page, "Ali Raza");
  await page.goto("/dev/access");
  await page.getByRole("link", { name: "Form check" }).click();
  await expect(page).toHaveURL(/\/dev\/forms$/);
});
