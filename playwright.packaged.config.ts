import { defineConfig } from "@playwright/test";

/** Needs a Mac, and the app that "npm run release:try" or "npm run package" built. */
export default defineConfig({
  testDir: "tests/packaged",
  outputDir: "test-results",
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 60_000 },
  reporter: [["list"]],
});
