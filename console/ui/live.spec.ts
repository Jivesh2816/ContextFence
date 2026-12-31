import { expect, test } from "@playwright/test";
import { serious } from "./accessibility";

/** Against a running local stack. Every assertion is about what the real backend answered. */

test.afterEach(async ({ page }) => {
  // Never leave the shared worker frozen or the dispatcher paused.
  await page.evaluate(() => fetch("/api/demo", { method: "POST", body: JSON.stringify({ step: "reset" }) }));
});

test("the live demo forces the race and shows the backend's own answers", async ({ page }) => {
  await page.goto("/demo");
  const run = async (name: string, action: string, text: RegExp) => {
    await page.getByRole("button", { name, exact: true }).click();
    const result = page.getByTestId(`result-${action}`);
    await expect(result).toContainText("Reported by the backend", { timeout: 25_000 });
    await expect(result).toContainText(text);
    return result;
  };
  await run("Create the clinic and ask the AI app", "seed", /The answer is current: .*9 AM to 8 PM/);
  await run("Start a slow background job", "hold", /frozen at build 2/);
  await run("Change the closing time to 9 PM", "update", /version 1 to version 2/);
  const blocked = await run("Ask for the answer again", "read", /Blocked with status 409.*version 1 of clinic-policy, current is 2/);
  await blocked.getByText(/Requests and answers/).click();
  await expect(blocked.getByText('"reason": "SOURCE_VERSION_CHANGED"')).toBeVisible();
  await expect(blocked).not.toContainText("8 PM");
  await run("Let the slow job finish", "release", /refused. Reason: STALE_INPUT/);
  await run("Rebuild what is affected", "resume", /Rebuilt: .*clinic-answer.*Untouched: store-answer.*9 AM to 9 PM/);
  await run("Check what the AI app was holding", "recheck", /old text was rejected.*passed the check/);
  await expect(page.locator("body")).not.toContainText(/local-demo-(admin|reader)/);

  expect(await serious(page)).toEqual([]);

  // The console shows the same run.
  await page.getByRole("link", { name: "Open this workspace in the console" }).click();
  await expect(page.getByText("4 of 4")).toBeVisible();
  const go = async (name: string) => {
    expect(await serious(page)).toEqual([]);
    await page.getByRole("navigation", { name: "Console" }).getByRole("link", { name }).click();
  };
  await go("Rejected results");
  await page.getByText(/Late result for opening-hours rejected/).click();
  await expect(page.getByText("STALE_INPUT").first()).toBeVisible();
  await go("Agent checks");
  await expect(page.getByText("Rejected, answer must be discarded")).toBeVisible();
  await expect(page.getByText("Valid when checked")).toBeVisible();
  await go("Jobs and timeline");
  await page.getByRole("button", { name: "opening-hours" }).first().click();
  await expect(page.getByText("none, no worker owns this job")).toBeVisible();
  await go("Guarded reads");
  await page.getByRole("button", { name: "Read it now" }).click();
  await expect(page.getByText("HTTP status")).toBeVisible();
  await go("Dependency graph");
  await page.getByRole("button", { name: /^clinic-answer Fresh/ }).click();
  await expect(page.getByRole("cell", { name: "clinic-policy" })).toBeVisible();
  await page.getByRole("link", { name: "Open artifact" }).click();
  await expect(page.getByText(/9 AM to 9 PM/)).toBeVisible();
  await expect(page.getByText("(active)")).toBeVisible();
  expect(await serious(page)).toEqual([]);
});

test("the walkthrough's live mode follows the same system", async ({ page }) => {
  await page.goto("/walkthrough?mode=live");
  await expect(page.getByText("Real requests to the ContextFence running on this computer.")).toBeVisible();
  await page.getByRole("button", { name: /^Start: read/ }).click();
  const states = page.getByRole("list", { name: "State of every part" });
  for (const [step, action] of ["seed", "hold", "update", "read", "release", "resume", "recheck"].entries()) {
    await expect(page.getByTestId(`result-${action}`)).toContainText("Reported by the backend", { timeout: 25_000 });
    if (action === "read") await expect(states).toContainText("Saved answer: Text withheld");
    if (step < 6) await page.getByRole("button", { name: /^Next:/ }).click();
  }
  await expect(states).toContainText("Saved answer: Closes 9 PM. Rebuilt.");
});

test("a run that was abandoned halfway can be cleaned up", async ({ page }) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Create the clinic and ask the AI app" }).click();
  await page.getByRole("button", { name: "Start a slow background job" }).click({ timeout: 25_000 });
  await expect(page.getByTestId("result-hold")).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(page.getByText("An earlier demo was left unfinished")).toBeVisible();
  await page.getByRole("button", { name: "Switch it back on" }).click();
  await expect(page.getByText("An earlier demo was left unfinished")).toHaveCount(0);
});
