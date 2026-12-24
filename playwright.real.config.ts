import { defineConfig } from "@playwright/test";

/** Drives the app with the real models. Needs a Mac that has them. */
export default defineConfig({
  testDir: "tests/real",
  outputDir: "test-results/real",
  workers: 1,
  timeout: 10 * 60_000,
  expect: { timeout: 3 * 60_000 },
  reporter: [["list"]],
});
