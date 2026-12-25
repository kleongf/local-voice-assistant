import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/app",
  outputDir: "test-results",
  // Every test starts its own copy of the app.
  workers: process.env.CI ? 1 : 2,
  // GitHub's Macs are slow: a long pretend answer takes them more than 10 seconds.
  timeout: process.env.CI ? 120_000 : 30_000,
  expect: { timeout: process.env.CI ? 25_000 : 7_000 },
  reporter: [["list"]],
});
