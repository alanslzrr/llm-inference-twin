import { defineConfig, devices } from "@playwright/test";

// Shared CI runners are slower than a workstation; local limits stay strict.
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  retries: ci ? 2 : 0,
  timeout: ci ? 60_000 : 30_000,
  expect: { timeout: ci ? 15_000 : 5_000 },
  outputDir: "../.local/evidence/cp02/test-results",
  reporter: [
    ["list"],
    ["json", { outputFile: "../.local/evidence/cp02/playwright-results.json" }],
  ],
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 1060 },
      },
    },
  ],
  webServer: {
    command: "node --import tsx scripts/e2e-server.ts",
    url: "http://127.0.0.1:3100/api/health",
    reuseExistingServer: false,
    timeout: ci ? 120_000 : 60_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
