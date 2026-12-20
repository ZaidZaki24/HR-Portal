import { execFileSync } from "node:child_process";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  actAs,
  backendPython,
  expectNoViolations,
  measuredScorecard,
  waitForHydration,
  yearFor,
} from "./helpers";

// Plan R2-3C end to end: the Scorecard Forecast Agent (plain BRD sections 7
// and 11; A-138 to A-149). The stand-in feeds send January to March; Finance
// approves the closed months; the daily snapshot is run once through the
// backend's dev command. Everyone who sees the scorecard sees the forecast
// and its track record; Finance drafts the ELT note, edits it and sends it;
// a CXO reads it.

const BACKEND = path.resolve(__dirname, "../../backend");
const FINANCE_CHECKER = "Mehwish Saleem"; // P041
const EMPLOYEE = "Zain Abbas"; // P024, Consumer
const CXO = "Omar Farooq"; // P004, JazzCash

function backend(...args: string[]) {
  execFileSync(backendPython(), ["-m", "app.platform.stand_in", ...args], {
    cwd: BACKEND,
    stdio: "inherit",
  });
}

test("the forecast after the March close, its track record and the ELT note", async ({
  page,
}, testInfo) => {
  const year = yearFor(testInfo, 33);
  const card = await measuredScorecard(page, year);

  // Before any month is closed, it says when it starts (A-138).
  await expect(page.getByTestId("forecast")).toContainText(
    `The forecast starts once March ${year} is closed for every line.`,
  );

  // The feeds send January to March; Finance approves the closed months.
  backend("load-results", String(year), `${year}-03`);
  await actAs(page, FINANCE_CHECKER);
  await page.goto(card);
  await page
    .getByTestId("waiting-results")
    .getByRole("button", { name: "Approve all 6" })
    .click();
  await expect(page.getByTestId("waiting-results")).toContainText(
    "Approved 6 results. They now count.",
  );
  backend("record-forecasts");

  // Anyone who sees the scorecard sees where it is forecast to land.
  await actAs(page, EMPLOYEE);
  await page.goto(card);
  const forecast = page.getByTestId("forecast");
  await expect(forecast).toContainText(`After the March ${year} close`);
  await expect(page.getByTestId("projected-score")).toContainText("%");
  await expect(forecast).toContainText("never used for pay");
  await expect(
    forecast.getByRole("table", {
      name: `Where each line of JazzWorld ${year} is forecast to land`,
    }),
  ).toBeVisible();
  // Its track record keeps the March forecast (A-145).
  await expect(page.getByTestId("track-record")).toContainText(`March ${year}`);
  await expect(page.getByTestId("track-record")).toContainText(
    "Final score not locked yet",
  );
  // No note for an employee (A-143).
  await expect(page.getByTestId("elt-note")).toHaveCount(0);
  await expectNoViolations(page, "forecast");

  // One tap gives a line's run-rate needed, sources and confidence.
  await forecast.getByRole("button", { name: "Service revenue" }).click();
  const detail = page.getByRole("dialog");
  await expect(detail).toContainText("Needed for target");
  await expect(detail).toContainText("Sources and confidence");
  await expect(detail).toContainText("Even months");
  await expectNoViolations(page, "forecast line");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Finance drafts the note, adds a line and sends it.
  await actAs(page, FINANCE_CHECKER);
  await page.goto(card);
  const note = page.getByTestId("elt-note");
  await expect(note).toContainText(`ELT note for March ${year}`);
  await waitForHydration(note.getByRole("button", { name: "Draft the note" }));
  await note.getByRole("button", { name: "Draft the note" }).click();
  await expect(page.getByTestId("note-draft")).toContainText(
    "Draft from the Scorecard Forecast Agent",
  );
  const text = note.getByLabel("The note");
  await expect(text).toHaveValue(
    new RegExp(`^JazzWorld ${year}: the forecast after the March close\\.`),
  );
  await expectNoViolations(page, "ELT note draft");
  await text.fill(
    `${await text.inputValue()}\n\nFinance will review Merchant growth in April.`,
  );
  await note.getByRole("button", { name: "Send to the ELT" }).click();
  await expect(forecast).toContainText(
    `The ELT note for March ${year} has been sent.`,
  );

  // A CXO reads it from the Scorecards screen.
  await actAs(page, CXO);
  await page.goto(`/scorecards?year=${year}`);
  await page.getByRole("link", { name: "ELT notes (1)" }).click();
  await page
    .getByRole("link", {
      name: `JazzWorld ${year} after the March ${year} close`,
    })
    .click();
  await expect(page.getByTestId("elt-note-text")).toContainText(
    "Finance will review Merchant growth in April.",
  );
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    `JazzWorld ${year}: after the March ${year} close`,
  );
  await expectNoViolations(page, "ELT note");
  const noteUrl = page.url();

  // Alex reads the forecast's figures and opens it (A-152).
  await page.goto(`/scorecards?year=${year}`);
  await page.getByRole("button", { name: "Talk to the portal" }).click();
  const dock = page.getByRole("region", { name: "Voice assistant" });
  await expect(dock.getByText(/^Hi Omar/)).toBeVisible();
  await dock.getByLabel("Ask the assistant").fill("What's the forecast?");
  await dock.getByRole("button", { name: "Send" }).click();
  const answer = dock.getByRole("listitem").filter({
    hasText: `After the March ${year} close, JazzWorld ${year} is projected to score`,
  });
  await expect(answer).toBeVisible();
  await expect(answer).toContainText("Finance sent the ELT note on");
  await expect(page).toHaveURL(new RegExp(`${card}#forecast$`));
  await expect(page.getByTestId("projected-score")).toBeVisible();

  // An employee is not among its readers.
  await actAs(page, EMPLOYEE);
  await page.goto(noteUrl);
  await expect(page.getByTestId("elt-note-text")).toHaveCount(0);
});
