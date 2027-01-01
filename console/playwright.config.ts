import { defineConfig } from "@playwright/test";

/**
 * Without a backend by default, which is what most visitors have. Set UI_LIVE_URL to a running stack, for
 * example http://localhost:3000, to run the live suite against it instead.
 */
const live = process.env.UI_LIVE_URL;

export default defineConfig({
  testDir: "ui",
  testMatch: live ? "live.spec.ts" : "site.spec.ts",
  outputDir: "test-results",
  fullyParallel: !live,
  // The live suite steers one shared worker, so its tests take turns.
  workers: live ? 1 : 2,
  timeout: live ? 90_000 : 30_000,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { baseURL: live ?? "http://localhost:3210", channel: process.env.UI_BROWSER, screenshot: "only-on-failure" },
  webServer: live ? undefined : {
    command: "node ui/serve.mjs", url: "http://localhost:3210/learn", reuseExistingServer: false,
    // Port 9 is never served, so every backend call fails at once.
    env: {
      PORT: "3210", HOSTNAME: "127.0.0.1", CONTEXTFENCE_API_URL: "http://127.0.0.1:9", CONTEXTFENCE_WORKER_URL: "http://127.0.0.1:9",
      CONTEXTFENCE_DEMO_CONTROLS: "true", CONTEXTFENCE_ADMIN_TOKEN: "not-a-real-token", CONTEXTFENCE_READ_TOKEN: "not-a-real-token",
    },
  },
});
