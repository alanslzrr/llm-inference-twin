import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.native.ts",
  workers: 1,
  retries: 0,
  timeout: 600000,
  outputDir: "../.local/evidence/cp06/native-test-results",
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:3000",
    trace: "off",
    actionTimeout: 10000,
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 1060 },
  },
});
