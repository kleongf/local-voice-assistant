import { appendFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rgPath } from "@vscode/ripgrep";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ChatModel } from "../../src/main/models";
import { ProjectFiles } from "../../src/main/project/files";
import { runCommand } from "../../src/main/project/run";
import { JOBS } from "./jobs";
import { makeProject, snapshot } from "./project";
import { type Work, work } from "./work";

/**
 * How much of an agent is the real model? Needs a Mac with the model.
 *
 *   ASSISTANT_PYTHON  the app's Python, with mlx-lm
 *   TRIAL_REPORT      where to write what happened, as JSON lines
 *   TRIAL_THINKING    "on", "off", or both if it is not set
 */
const report = process.env.TRIAL_REPORT ?? resolve("trial-report.jsonl");
const JOB_LIMIT_MS = 4 * 60_000;
const settings = (process.env.TRIAL_THINKING ?? "off,on").split(",").map((word) => word === "on");

const model = new ChatModel(
  () => {},
  (line) => console.error(line),
);

beforeAll(async () => {
  writeFileSync(report, "");
  model.start({ python: process.env.ASSISTANT_PYTHON ?? "python3", scripts: resolve("python") });
  await model.ready();
}, 180_000);
afterAll(() => model.stop());

describe.each(settings)("thinking: %s", (thinking) => {
  test.each(JOBS)(
    "$name",
    async (job) => {
      const folder = await mkdtemp(join(tmpdir(), "trial-"));
      try {
        await makeProject(folder, job.setup ?? {});
        const before = await snapshot(folder);
        const files = await ProjectFiles.open(folder, rgPath);
        const signal = AbortSignal.timeout(JOB_LIMIT_MS);
        const started = Date.now();
        const done: Work = await work(
          await model.server(signal),
          files,
          { ...job, thinking },
          signal,
        );
        const seconds = Math.round((Date.now() - started) / 100) / 10;
        const after = await snapshot(folder);
        const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
          (name) => before[name] !== after[name],
        );
        const unasked = changed.filter((name) => !job.mayChange?.test(name));
        // Tests that the model changed must not decide if its code is right.
        if (job.name !== "change a setting" && !job.name.startsWith("add a test")) {
          for (const name of changed.filter((name) => name in before && /^test\//.test(name))) {
            if (job.name !== "rename a function")
              await writeFile(join(folder, name), before[name]!);
          }
        }
        const problem =
          (await job.check({
            ...done,
            files: after,
            run: (command) => runCommand(command, files.folder),
          })) ?? "";
        const ok = !problem && !done.stopped && unasked.length === 0;
        appendFileSync(
          report,
          `${JSON.stringify({ job: job.name, mode: job.mode, thinking, ok, problem, unasked, changed, seconds, ...done })}\n`,
        );
        expect({ problem, stopped: done.stopped, unasked }).toEqual({
          problem: "",
          stopped: "",
          unasked: [],
        });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
    JOB_LIMIT_MS + 60_000,
  );
});
