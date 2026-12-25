import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { runCommand } from "../../src/main/project/run";

/** What a command can and cannot reach, with the system's own sandbox. */
let folder: string;
let outside: string;

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "sandbox-")));
  await mkdir(join(folder, ".git/hooks"), { recursive: true });
  // Its name says what it is, in case a failed run leaves it behind.
  outside = join(homedir(), `.assistant-sandbox-test-${process.pid}`);
  await writeFile(outside, "hunter2");
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
  await rm(outside, { force: true });
});

test("a command works in the project", async () => {
  const { output, exitCode } = await runCommand("echo hi > a.txt && cat a.txt && pwd", folder);
  expect({ output, exitCode }).toEqual({ output: `hi\n${folder}`, exitCode: 0 });
});
test("Node and Git work", async () => {
  const { output, exitCode } = await runCommand("node --version && git --version", folder);
  expect({ output, exitCode }).toMatchObject({ exitCode: 0 });
  expect(output).toMatch(/^v\d+.*\ngit version/);
});
test("a commit can be made, and Git has nothing to complain about", async () => {
  const command =
    "git init -q repo && cd repo && echo x > a.txt && git add a.txt && git status --short && " +
    "git -c user.name=Test -c user.email=test@localhost commit -q -m First && git log --format=%s";
  const { output, exitCode } = await runCommand(command, folder);
  expect({ output, exitCode }).toEqual({ output: "A  a.txt\nFirst", exitCode: 0 });
});
test("the home folder cannot be read", async () => {
  const { output } = await runCommand(`cat ${outside}; ls -a ${homedir()}`, folder);
  expect(output).not.toContain("hunter2");
});
test("the home folder cannot be changed", async () => {
  await runCommand(`echo x > ${outside}; rm -f ${outside}; echo x > ${outside}-new`, folder);
  expect(await readFile(outside, "utf8")).toBe("hunter2");
  expect(existsSync(`${outside}-new`)).toBe(false);
});
test("Git hooks cannot be added", async () => {
  await runCommand("echo x > .git/hooks/pre-commit", folder);
  expect(existsSync(join(folder, ".git/hooks/pre-commit"))).toBe(false);
});
test("there is no internet", async () => {
  const command = "curl -sS -m 10 https://example.com";
  const { output, exitCode } = await runCommand(command, folder);
  expect(exitCode).not.toBe(0);
  expect(output).not.toContain("Example Domain");
});
test("passwords in the app's environment are not passed on", async () => {
  process.env.TRIAL_PASSWORD = "hunter2";
  expect((await runCommand("env", folder)).output).not.toContain("hunter2");
});
test("stopping a command stops what it started", async () => {
  const abort = new AbortController();
  setTimeout(() => abort.abort(new Error("stopped")), 1000);
  const command = "(sleep 3; echo late > late.txt) & sleep 30";
  await expect(runCommand(command, folder, { signal: abort.signal })).rejects.toThrow("stopped");
  await new Promise((done) => setTimeout(done, 3000));
  expect(existsSync(join(folder, "late.txt"))).toBe(false);
}, 15_000);
test("a command that leaves something running still ends", async () => {
  const started = Date.now();
  await runCommand("sleep 20 & echo done", folder);
  expect(Date.now() - started).toBeLessThan(5000);
});
