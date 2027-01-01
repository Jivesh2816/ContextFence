import { expect, test } from "@playwright/test";
import { serious } from "./accessibility";

const PAGES = ["/", "/walkthrough", "/demo", "/learn", "/benchmark", "/console", "/graph", "/artifacts", "/activity", "/rejections", "/reads", "/agent-checks"];
const CONSOLE = ["/console", "/graph", "/artifacts", "/activity", "/rejections", "/reads", "/agent-checks"];
const WS = "11111111-2222-3333-4444-555555555555";

for (const theme of ["light", "dark"] as const) {
  for (const path of PAGES) {
    test(`${path} is accessible and error-free in ${theme} mode, on desktop and phone`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme: theme, reducedMotion: "reduce", viewport: { width: 1280, height: 850 } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (path !== "/" && path !== "/learn" && path !== "/walkthrough" && path !== "/benchmark") await expect(page.getByText(/is not answering|is not available/).first()).toBeVisible();
      expect(await serious(page)).toEqual([]);
      await page.setViewportSize({ width: 375, height: 740 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect(await serious(page)).toEqual([]);
      expect(errors).toEqual([]);
      await context.close();
    });
  }
}

test("the homepage shows both apps before and after the policy changes", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("The clinic closes at 8 PM.")).toHaveCount(2);
  await page.getByRole("button", { name: "Change it to 9 PM" }).click();
  await expect(page.getByText("Outdated, and nobody can tell")).toBeVisible();
  await expect(page.getByText("Old answer blocked")).toBeVisible();
  await expect(page.getByText("The clinic closes at 9 PM.")).toBeVisible();
  await expect(page.getByText("The clinic closes at 8 PM.")).toHaveCount(1);
});

test("the homepage names the limits next to the results and links everywhere", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByText("ContextFence does not close this gap.")).toBeVisible();
  await expect(main.getByText(/They do not predict a production system/)).toBeVisible();
  for (const name of [/Guided walkthrough/, /^Live demo/, /Engineering console/, /^Benchmarks/, /^Learn/, /GitHub documentation/]) {
    await expect(main.getByRole("link", { name })).toBeVisible();
  }
});

test("old console links still work", async ({ page }) => {
  await page.goto(`/?ws=${WS}`);
  await expect(page).toHaveURL(`/console?ws=${WS}`);
});

test("the illustrated walkthrough runs through all seven steps without asking the backend", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) calls.push(r.url()); });
  await page.goto("/walkthrough");
  await expect(page.getByText("It does not contact ContextFence and measures nothing.")).toBeVisible();
  const titles = ["An AI app reads", "A background worker", "The clinic changes", "The outdated answer is blocked", "finishes too late", "Only the affected pieces", "checks before it answers"];
  for (const [i, title] of titles.entries()) {
    await expect(page.getByRole("heading", { level: 2 })).toContainText(title);
    await expect(page.getByText(`Step ${i + 1} of 7`)).toBeVisible();
    const states = page.getByRole("list", { name: "State of every part" });
    if (i === 3) await expect(states).toContainText("Saved answer: Text withheld. Out of date.");
    if (i === 5) await expect(states).toContainText("Store answer: Returns: 30 days. Current.");
    if (i < 6) await page.getByRole("button", { name: /^Next:/ }).click();
  }
  await expect(page.getByText(/One gap remains/)).toBeVisible();
  await page.getByRole("button", { name: /Start work ?: A background worker starts processing/ }).click();
  await expect(page.getByText("Step 2 of 7")).toBeVisible();
  expect(calls).toEqual([]);
});

test("live mode says that it is unavailable and does not fall back to invented results", async ({ page }) => {
  await page.goto("/walkthrough?mode=live");
  await expect(page.getByText("The live system is not available")).toBeVisible();
  await expect(page.getByText("Reported by the backend")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Start|^Next/ })).toHaveCount(0);
});

test("the console withholds everything while the API is unreachable, and the benchmarks stay readable", async ({ page }) => {
  for (const path of CONSOLE) {
    await page.goto(path);
    await expect(page.getByText("ContextFence is not answering")).toBeVisible();
    await expect(page.getByRole("main").getByRole("table")).toHaveCount(0);
  }
  await page.goto("/benchmark");
  await expect(page.getByText("The dense graph is the unfavourable case.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agent answers" })).toBeVisible();
});

test("loading, empty, unknown and failing backends look different from each other", async ({ page }) => {
  let answer: () => Promise<{ status: number; json: unknown }> = () => new Promise(() => {});
  await page.route("**/api/cf/workspaces", async (route) => route.fulfill(await answer()));
  await page.goto("/console");
  await expect(page.getByRole("main").getByRole("status")).toContainText("Connecting to ContextFence");
  await page.unroute("**/api/cf/workspaces");

  answer = async () => ({ status: 200, json: [] });
  await page.route("**/api/cf/workspaces", async (route) => route.fulfill(await answer()));
  await page.goto("/console");
  await expect(page.getByText("No workspace yet")).toBeVisible();

  answer = async () => ({ status: 200, json: [{ id: WS, slug: "clinic" }] });
  await page.goto("/console?ws=99999999-2222-3333-4444-555555555555");
  await expect(page.getByText("This workspace does not exist here")).toBeVisible();

  await page.route("**/api/cf/workspaces/*/**", (route) => route.fulfill({ status: 503, json: { code: "UNAVAILABLE", message: "The database cannot be reached." } }));
  await page.goto(`/artifacts?ws=${WS}`);
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("The database cannot be reached.");
});

test("an artifact shows no text while its state cannot be confirmed", async ({ page }) => {
  let read: { status: number; json: unknown } = { status: 200, json: { artifactId: WS, status: "FRESH", payload: { text: "Open until 8 PM" }, validatedAt: "2026-01-01T10:00:00Z" } };
  await page.route("**/api/cf/workspaces", (route) => route.fulfill({ json: [{ id: WS, slug: "clinic" }] }));
  await page.route("**/api/cf/workspaces/*/**", (route) => route.fulfill({ json: { items: [], nextCursor: null, manifest: [], directSources: [], directArtifacts: [] } }));
  await page.route(`**/api/cf/workspaces/*/artifacts/${WS}`, (route) => route.fulfill(read));
  await page.goto(`/artifacts/${WS}?ws=${WS}`);
  await expect(page.getByText("Open until 8 PM")).toBeVisible();
  read = { status: 503, json: { artifactId: WS, status: "UNAVAILABLE", reason: "VALIDATION_UNAVAILABLE" } };
  await expect(page.getByText("Content withheld")).toBeVisible();
  await expect(page.getByText("Open until 8 PM")).toHaveCount(0);
});

test("demo controls and the read proxy refuse what they should", async ({ request }) => {
  const refused: Record<string, string>[] = [{ "sec-fetch-site": "cross-site" }, {}, { "sec-fetch-site": "same-origin", host: "attacker.example" }];
  for (const headers of refused) {
    expect((await request.post("/api/demo", { headers, data: { step: "seed" } })).status()).toBe(403);
  }
  expect((await request.get(`/api/cf/workspaces/${WS}/artifacts/${WS}/rebuild`)).status()).toBe(404);
  expect((await request.post("/api/cf/workspaces", { data: {} })).status()).toBe(405);
});

test("the theme can be switched and is remembered", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("button", { name: /light and dark/ }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("the phone menu reaches every page", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Learn" }).click();
  await expect(page).toHaveURL("/learn");
  await expect(page.getByRole("navigation", { name: "Menu" })).toHaveCount(0);
});

test("the Learn page explains parts, terms and the publication rule", async ({ page }) => {
  await page.goto("/learn");
  await page.getByRole("button", { name: "Redis Remembers bytes" }).locator("visible=true").click();
  await expect(page.getByRole("heading", { name: "Redis", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "A worker starts" }).click();
  await page.getByRole("button", { name: "Someone edits the source" }).click();
  await page.getByRole("button", { name: "The worker publishes" }).click();
  await expect(page.getByText(/Refused \(STALE_INPUT\)/)).toBeVisible();
  await expect(page.getByText("Obsolete answers in the test: 20 of 20")).toBeVisible();
});
