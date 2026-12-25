import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

/** Tries the agent with the real model. See tests/trial/trial.test.ts. */
export default defineConfig({
  resolve: { alias: { "@shared": resolve("src/shared") } },
  test: { include: ["tests/trial/**/*.test.ts"], fileParallelism: false },
});
