import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { runCommand } from "../../src/main/project/run";
import { JOBS } from "./jobs";
import { makeProject, snapshot } from "./project";

/** Without a model: each check fails for doing nothing, and passes for a good answer. */
test.each(JOBS)("$name", async (job) => {
  const folder = await mkdtemp(join(tmpdir(), "checks-"));
  const run = (command: string) => runCommand(command, folder);
  try {
    await makeProject(folder, job.setup ?? {});
    const nothing = { answer: "Done.", files: await snapshot(folder), commands: [], run };
    expect(await job.check(nothing)).toBeTruthy();
    for (const [name, content] of Object.entries(job.example.files ?? {})) {
      const path = join(folder, name);
      await mkdir(dirname(path), { recursive: true });
      if (content === null) await rm(path);
      else await writeFile(path, content);
      expect(name).toMatch(job.mayChange!);
    }
    const command = job.example.command;
    const good = {
      answer: job.example.answer ?? "Done.",
      files: await snapshot(folder),
      commands: command ? [{ command, output: "", exitCode: 1 }] : [],
      run,
    };
    expect(await job.check(good)).toBeUndefined();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
