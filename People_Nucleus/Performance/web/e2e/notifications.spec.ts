import { expect, test, type Page } from "@playwright/test";

import { actAs, signInAs } from "./helpers";

// In-app notifications (plan 1A). Nothing sends them until plan 3B, so the
// dev access check sends a sample. The database outlives a test run: counts
// are compared with where they started.

async function unread(page: Page): Promise<number> {
  const label =
    (await page.getByTestId("notifications-bell").getAttribute("aria-label")) ??
    "";
  const match = label.match(/(\d+) unread/);
  return match ? Number(match[1]) : 0;
}

async function sendSample(page: Page) {
  await page.goto("/dev/access");
  await page
    .getByRole("button", { name: "Send me a sample notification" })
    .click();
}

test("a sample arrives, is counted, and is marked read", async ({ page }) => {
  await signInAs(page, "Rabia Anwar");
  const before = await unread(page);

  await sendSample(page);
  await expect(page.getByTestId("notifications-bell")).toHaveAttribute(
    "aria-label",
    `Notifications, ${before + 1} unread`,
  );

  await page.getByTestId("notifications-bell").click();
  await expect(
    page.getByRole("heading", { name: "Notifications" }),
  ).toBeVisible();
  const row = page.getByRole("row", { name: /Sample reminder/ }).first();
  await expect(row).toContainText("Unread");
  await row.getByRole("button", { name: "Mark read: Sample reminder" }).click();

  await expect(page.getByTestId("notifications-bell")).toHaveAttribute(
    "aria-label",
    before === 0 ? "Notifications" : `Notifications, ${before} unread`,
  );
});

test("each person sees only their own", async ({ page }) => {
  await signInAs(page, "Ali Raza");
  await sendSample(page);
  await page.goto("/notifications");
  await expect(
    page.getByRole("row", { name: /Sample reminder/ }).first(),
  ).toBeVisible();

  // The Group CEO sees everyone's goals, but no one else's notifications.
  // (The reminders job may have sent the CEO their own monthly
  // self-reflection prompt, plan R2-2A, so the list need not be empty.)
  await actAs(page, "Ayesha Rahman");
  await page.goto("/notifications");
  await expect(
    page.getByRole("heading", { name: "Notifications", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: /Sample reminder/ })).toHaveCount(
    0,
  );
});
