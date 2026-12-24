import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/app",
  outputDir: "test-results",
  // Every test starts its own copy of the app.
  workers: process.env.CI ? 1 : 2,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: [["list"]],
});
