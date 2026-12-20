import path from "node:path";

import {
  expect,
  test,
  type Browser,
  type Page,
  type PlaywrightWorkerArgs,
  type TestInfo,
} from "@playwright/test";

import { signInAs } from "./helpers";

/**
 * When Alex listens (A-92), with real audio through Chrome's fake
 * microphone and the real speech detector, on the developers' listening
 * page (no speech service needed). Fixtures: e2e/audio (make_fixtures.py).
 * The scenario IDs are those of docs/voice_hardening_plan.md, section 2.6.
 */

/**
 * A browser of its own whose microphone plays this file in a loop: Chrome
 * takes the file at launch, so each test starts one.
 */
async function withMicrophone(
  playwright: PlaywrightWorkerArgs["playwright"],
  testInfo: TestInfo,
  file: string,
): Promise<{ page: Page }> {
  const browser = await playwright.chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${path.join(__dirname, "audio", file)}`,
    ],
  });
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    permissions: ["microphone"],
  });
  opened.push(browser);
  const page = await context.newPage();
  await signInAs(page, "Fatima Zaidi");
  await page.goto("/dev/listening");
  await page.getByRole("button", { name: "Start the microphone" }).click();
  await expect(page.getByRole("button", { name: "Tap to talk" })).toBeVisible({
    timeout: 30_000, // the first load fetches the runtime and the models
  });
  return { page };
}

const opened: Browser[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((browser) => browser.close()));
});

// The fake microphone is Chrome's; the listening rules do not depend on the
// screen, so these run once, on the desktop project.
test.skip(({ isMobile }) => isMobile, "desktop only: one audio run");

const mode = (page: Page) => page.getByTestId("listen-mode");

test.describe("silence (L-02)", () => {
  const file = "silence.wav";

  test("listening stops 3 seconds after the tap when nothing is said", async ({
    playwright,
  }, testInfo) => {
    const { page } = await withMicrophone(playwright, testInfo, file);
    await expect(mode(page)).toHaveAttribute("data-mode", "standby");
    await expect(page.getByTestId("listen-sending")).toHaveText("No");
    await page.getByRole("button", { name: "Tap to talk" }).click();
    await expect(mode(page)).toHaveAttribute("data-mode", "listening");
    await expect(page.getByTestId("listen-sending")).toHaveText("Yes");
    // Still listening at 2 seconds, stopped by 4.
    await page.waitForTimeout(2000);
    await expect(mode(page)).toHaveAttribute("data-mode", "listening");
    await expect(mode(page)).toHaveAttribute("data-mode", "standby", {
      timeout: 2000,
    });
    await expect(page.getByTestId("listen-stopped")).toHaveText(
      "3 seconds without speech",
    );
    await expect(page.getByTestId("listen-sending")).toHaveText("No");
  });

  test("the clock waits while Alex answers, then listens for 3 more seconds (L-05)", async ({
    playwright,
  }, testInfo) => {
    const { page } = await withMicrophone(playwright, testInfo, file);
    await page.getByRole("button", { name: "Tap to talk" }).click();
    await page.getByRole("button", { name: "Pretend Alex answers" }).click();
    await page.waitForTimeout(6000);
    await expect(mode(page)).toHaveAttribute("data-mode", "busy");
    await page.getByRole("button", { name: "Answer finished" }).click();
    await expect(mode(page)).toHaveAttribute("data-mode", "listening");
    await expect(mode(page)).toHaveAttribute("data-mode", "standby", {
      timeout: 4500,
    });
  });

  test("Stop ends listening at once (L-07)", async ({
    playwright,
  }, testInfo) => {
    const { page } = await withMicrophone(playwright, testInfo, file);
    await page.getByRole("button", { name: "Tap to talk" }).click();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(mode(page)).toHaveAttribute("data-mode", "standby");
    await expect(page.getByTestId("listen-stopped")).toHaveText("Stop");
  });
});

test.describe("noise (L-03)", () => {
  const file = "noise.wav";

  test("fan noise, hum and typing are not speech: listening still stops after 3 seconds", async ({
    playwright,
  }, testInfo) => {
    const { page } = await withMicrophone(playwright, testInfo, file);
    await page.getByRole("button", { name: "Tap to talk" }).click();
    await expect(mode(page)).toHaveAttribute("data-mode", "standby", {
      timeout: 4000,
    });
    await expect(page.getByTestId("listen-stopped")).toHaveText(
      "3 seconds without speech",
    );
  });
});

test.describe("speech", () => {
  const file = "speech.wav";

  test("someone talking keeps it listening past 3 seconds, until Stop", async ({
    playwright,
  }, testInfo) => {
    const { page } = await withMicrophone(playwright, testInfo, file);
    await page.getByRole("button", { name: "Tap to talk" }).click();
    await page.waitForTimeout(6000);
    await expect(mode(page)).toHaveAttribute("data-mode", "listening");
    expect(
      Number(await page.getByTestId("speech-frames").textContent()),
    ).toBeGreaterThan(20);
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(mode(page)).toHaveAttribute("data-mode", "standby");
  });
});

test.describe("speech with pauses (L-04)", () => {
  const file = "speech_pause.wav";

  test("pauses of 2.5 seconds do not stop it", async ({
    playwright,
  }, testInfo) => {
    const { page } = await withMicrophone(playwright, testInfo, file);
    await page.getByRole("button", { name: "Tap to talk" }).click();
    await page.waitForTimeout(10_000);
    await expect(mode(page)).toHaveAttribute("data-mode", "listening");
  });
});
