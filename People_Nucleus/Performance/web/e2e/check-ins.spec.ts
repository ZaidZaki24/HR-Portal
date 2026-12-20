import { expect, test, type Page } from "@playwright/test";

import { actAs, expectNoViolations, signInAs } from "./helpers";

// Plan R2-2B end to end: a check-in (plain BRD section 6) on the Microsoft 365
// stand-in. Fatima Zaidi (P011) is Ali Raza's (P012) line manager. Check-ins
// are never deleted, so each run books its own and follows it by its address.
// The slot is yesterday, so the stand-in already has a transcript for it.

/** Yesterday in Pakistan time, as a date input takes it. */
function yesterday(): string {
  const pakistanNow = Date.now() + 5 * 60 * 60 * 1000;
  return new Date(pakistanNow - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function state(page: Page) {
  return page.getByTestId("check-in-state");
}

test("a check-in is booked, recorded with both consents, summarised, commented on and confirmed", async ({
  page,
}, testInfo) => {
  test.slow(); // one long journey with three accessibility scans
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const day = yesterday();

  // Fatima books: busy times for the day, then the time.
  await signInAs(page, "Fatima Zaidi");
  await page.goto(`/check-ins/new?employee=P012&day=${day}`);
  await expect(page.getByRole("heading", { name: /^Busy on/ })).toBeVisible();
  await expectNoViolations(page, "book a check-in");
  const book = page.getByRole("form", { name: "Book a check-in" });
  await book.getByLabel("Starts (Pakistan time)").fill("10:00");
  await book.getByLabel("Ends (Pakistan time)").fill("10:30");
  await book.getByRole("button", { name: "Book the check-in" }).click();
  await expect(await state(page)).toHaveText("Proposed");
  const address = page.url();

  await page
    .getByRole("button", { name: "Schedule and send the invite" })
    .click();
  await expect(await state(page)).toHaveText("Scheduled");
  await expect(page.getByRole("link", { name: "Join in Teams" })).toBeVisible();

  // Record: it needs both people to agree.
  await page.getByRole("button", { name: "Record and transcribe" }).click();
  await expect(page.getByTestId("recording-state")).toHaveText(
    "Not recording. Waiting for Ali Raza and Fatima Zaidi to agree.",
  );
  await page.getByRole("button", { name: "I agree to the recording" }).click();
  await expect(page.getByTestId("recording-state")).toHaveText(
    "Not recording. Waiting for Ali Raza to agree.",
  );

  await actAs(page, "Ali Raza");
  await page.goto(address);
  await page.getByRole("button", { name: "I agree to the recording" }).click();
  await expect(page.getByTestId("recording-state")).toContainText("Recording.");
  await expectNoViolations(page, "check-in, recording");

  // Held: the transcript is there for the two of them.
  await actAs(page, "Fatima Zaidi");
  await page.goto(address);
  await page.getByRole("button", { name: "Mark as held" }).click();
  await expect(await state(page)).toHaveText("Held, summary to write");
  await page.getByRole("link", { name: "Read the transcript" }).click();
  await expect(page.getByTestId("transcript-text")).toContainText("Ali Raza:");

  // The Feedback Agent drafts the summary from the transcript (plan R2-2C);
  // Fatima checks it, changes it and sends it.
  await page.getByRole("button", { name: "Draft the summary" }).click();
  await expect(page.getByTestId("summary-draft")).toBeVisible();
  const summary = page.getByRole("form", { name: "Check-in summary" });
  await expect(summary.getByLabel("What went well")).not.toHaveValue("");
  await expect(summary.getByLabel("What to improve")).not.toHaveValue("");
  await page.getByText("Sources and confidence").click();
  await expect(page.getByTestId("summary-draft")).toContainText(
    "Written rules standing in for the AI model.",
  );
  await expectNoViolations(page, "check-in, summary draft");
  await summary
    .getByLabel("What went well")
    .fill(`Merchant drive ahead of plan ${stamp}`);
  await summary.getByLabel("What to improve").fill("Hand-offs to onboarding.");
  await summary
    .getByRole("textbox", { name: "Action 1 (optional)", exact: true })
    .fill("Agree a hand-off checklist");
  await summary.getByRole("button", { name: "Send the summary" }).click();
  await expect(await state(page)).toHaveText("Summary sent");
  await expect(
    page.getByText("Started from a Feedback Agent draft."),
  ).toBeVisible();

  // Ali comments instead of confirming; it goes back to Fatima.
  await actAs(page, "Ali Raza");
  await page.goto(address);
  await expect(page.getByText(/^To confirm or comment by/)).toBeVisible();
  const comment = page.getByRole("form", { name: "Comment on the summary" });
  await comment
    .getByLabel("What should change")
    .fill("The checklist is a shared action.");
  await comment.getByRole("button", { name: /^Send comment/ }).click();
  await expect(
    page.getByText("The checklist is a shared action.").first(),
  ).toBeVisible();
  await expect(
    page.getByRole("form", { name: "Confirm the summary" }),
  ).toHaveCount(0);

  await actAs(page, "Fatima Zaidi");
  await page.goto(address);
  const again = page.getByRole("form", { name: "Check-in summary" });
  await expect(again.getByLabel("What went well")).toHaveValue(
    `Merchant drive ahead of plan ${stamp}`,
  );
  await again
    .getByLabel("What to improve")
    .fill("Hand-offs to onboarding, owned by both.");
  await again.getByRole("button", { name: "Send the summary again" }).click();
  await expect(page.getByTestId("summary-v2")).toBeVisible();

  // Ali confirms: the transcript is deleted.
  await actAs(page, "Ali Raza");
  await page.goto(address);
  const confirm = page.getByRole("form", { name: "Confirm the summary" });
  await confirm.getByRole("button", { name: "Confirm the summary" }).click();
  await expect(await state(page)).toHaveText("Confirmed");
  await expect(page.getByRole("heading", { name: "Transcript" })).toHaveCount(
    0,
  );
  await expectNoViolations(page, "check-in, confirmed");

  // It is a row in My performance, and the manager's team list shows it.
  await page.goto(`/?year=${day.slice(0, 4)}`);
  const list = page.getByRole("table", {
    name: "KPIs, check-ins and feedback",
  });
  await expect(
    list
      .getByRole("row")
      .filter({ hasText: "Confirmed. With Fatima Zaidi" })
      .first(),
  ).toBeVisible();

  await actAs(page, "Fatima Zaidi");
  await page.goto("/team");
  const ali = page
    .getByRole("table", { name: "People whose goals you can see" })
    .getByRole("row", { name: /Ali Raza/ });
  await expect(
    ali.getByRole("link", { name: /^Book a check-in/ }),
  ).toBeVisible();
  await expect(ali).not.toContainText("None yet");
});

test("the Feedback Agent suggests a slot and the manager books it", async ({
  page,
}) => {
  await signInAs(page, "Fatima Zaidi");
  await page.goto("/check-ins/new?employee=P012");
  await page.getByRole("button", { name: "Suggest a slot" }).click();
  const offered = page.getByTestId("slot-suggestions");
  await expect(offered.getByRole("button").first()).toBeVisible();
  await expectNoViolations(page, "book a check-in, slots");
  await offered.getByRole("button").first().click();
  const book = page.getByRole("form", { name: "Book a check-in" });
  await expect(book.getByLabel("Day")).not.toHaveValue("");
  await expect(book.getByLabel("Starts (Pakistan time)")).not.toHaveValue("");
  await expect(book.getByLabel("Ends (Pakistan time)")).not.toHaveValue("");
  // It is still the manager's booking: the fields stay editable.
  await expect(book.getByLabel("Starts (Pakistan time)")).toBeEditable();
  await book.getByRole("button", { name: "Book the check-in" }).click();
  await expect(page.getByTestId("check-in-state")).toHaveText("Proposed");
});

test("only the line manager is offered booking, and only the two see the page", async ({
  page,
}) => {
  // Usman Tariq is Fatima's manager: he sees Ali on his team list but does not book.
  await signInAs(page, "Usman Tariq");
  await page.goto("/team");
  const ali = page
    .getByRole("table", { name: "People whose goals you can see" })
    .getByRole("row", { name: /Ali Raza/ });
  await expect(ali.getByRole("link", { name: /^Book a check-in/ })).toHaveCount(
    0,
  );
  await page.goto("/check-ins/new?employee=P012&day=2027-02-03");
  await expect(page.getByText("Not part of your role")).toBeVisible();
});
