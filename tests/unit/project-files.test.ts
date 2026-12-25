import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rgPath } from "@vscode/ripgrep";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProjectFiles } from "../../src/main/project/files";
import { runProjectTool, type ToolContext } from "../../src/main/project/tools";

let outer: string;
let folder: string;
let files: ProjectFiles;

beforeEach(async () => {
  outer = await mkdtemp(join(tmpdir(), "project-"));
  folder = join(outer, "app");
  await mkdir(join(folder, "src"), { recursive: true });
  await mkdir(join(folder, ".git"));
  await writeFile(join(folder, "src/a.js"), "const a = 1;\nconst b = 1;\n");
  await writeFile(join(folder, ".env"), "KEY=hunter2\n");
  await writeFile(join(folder, ".git/config"), "hunter2\n");
  await writeFile(join(outer, "outside.txt"), "hunter2\n");
  files = await ProjectFiles.open(folder, rgPath);
});
afterEach(() => rm(outer, { recursive: true }));

test("reads with line numbers, and says how to read on", async () => {
  expect(await files.read("src/a.js")).toBe("1\tconst a = 1;\n2\tconst b = 1;");
  const long = Array.from({ length: 900 }, (_, index) => `line ${index + 1}`).join("\n");
  await writeFile(join(folder, "long.txt"), long);
  const part = await files.read("long.txt");
  const next = Number(/start_line (\d+)/.exec(part)![1]);
  expect(part.length).toBeLessThan(4200);
  expect(await files.read("long.txt", next)).toMatch(new RegExp(`^${next}\tline ${next}\n`));
});

test.each(["../outside.txt", "/etc/passwd", "src/../../outside.txt"])(
  "%s is out of reach",
  async (path) => {
    await expect(files.read(path)).rejects.toThrow("outside the project");
    await expect(files.create(path, "x")).rejects.toThrow("outside the project");
  },
);

test("links that lead out are not followed", async () => {
  await symlink(outer, join(folder, "up"));
  await symlink(join(outer, "new.txt"), join(folder, "nowhere"));
  await expect(files.read("up/outside.txt")).rejects.toThrow("outside the project");
  await expect(files.create("up/new.txt", "x")).rejects.toThrow("outside the project");
  await expect(files.create("nowhere", "x")).rejects.toThrow("leads nowhere");
});

test.each([".env", ".ENV", "keys/server.pem", ".git/config", ".git/hooks/pre-commit"])(
  "%s is off limits",
  async (path) => {
    await expect(files.read(path)).rejects.toThrow(/passwords|off limits/);
    await expect(files.create(path, "x")).rejects.toThrow(/passwords|off limits/);
  },
);

test("search finds names and text, but not secrets", async () => {
  expect(await files.search("")).toBe("src/a.js");
  expect(await files.search("A.js")).toContain("Files with that name:\nsrc/a.js");
  expect(await files.search("const b")).toBe("Lines with that text:\nsrc/a.js:2:const b = 1;");
  expect(await files.search("hunter2")).toContain("Nothing in the project");
  expect(await files.search("--files")).toContain("Nothing in the project");
});

test("edits need a fresh read and one exact match", async () => {
  await expect(files.edit("src/a.js", "a = 1", "a = 2")).rejects.toThrow("read_file");
  await files.read("src/a.js");
  await expect(files.edit("src/a.js", "= 1", "= 2")).rejects.toThrow("2 times");
  await files.edit("src/a.js", "a = 1", "a = $&");
  expect(await readFile(join(folder, "src/a.js"), "utf8")).toBe("const a = $&;\nconst b = 1;\n");
  await writeFile(join(folder, "src/a.js"), "const a = 9;\n");
  await expect(files.edit("src/a.js", "a = 9", "a = 2")).rejects.toThrow("has changed");
});

test("a new file cannot replace one", async () => {
  expect(await files.create("docs/new.md", "hi")).toBe("Created docs/new.md.");
  await expect(files.create("src/a.js", "x")).rejects.toThrow("already exists");
});

const call = (name: string, given: object) => ({
  id: "1",
  name,
  arguments: JSON.stringify(given),
});
const context = (more: Partial<ToolContext>): ToolContext => ({
  files,
  mode: "build",
  reproduced: false,
  allow: () => Promise.resolve(true),
  ...more,
});

test("plan mode refuses changes without asking", async () => {
  const allow = vi.fn();
  for (const refused of [
    call("write_file", { path: "x.js", content: "x" }),
    call("run_command", { command: "ls", destructive: false }),
  ]) {
    const { result } = await runProjectTool(context({ mode: "plan", allow }), refused);
    expect(result).toContain("Plan mode");
  }
  expect(allow).not.toHaveBeenCalled();
});

test("debug mode wants the problem shown first", async () => {
  const write = call("write_file", { path: "x.js", content: "x" });
  const before = await runProjectTool(context({ mode: "debug" }), write);
  expect(before.result).toContain("shows the problem");
  const after = await runProjectTool(context({ mode: "debug", reproduced: true }), write);
  expect(after.failed).toBe(false);
});

test("what the user declines does not happen", async () => {
  const allow = vi.fn(() => Promise.resolve(false));
  const write = call("write_file", { path: "x.js", content: "x" });
  expect((await runProjectTool(context({ allow }), write)).result).toContain("did not allow");
  await expect(files.read("x.js")).rejects.toThrow("no file");
  const remove = call("run_command", { command: "rm -rf src", destructive: "false" });
  await runProjectTool(context({ allow }), remove);
  expect(allow).toHaveBeenLastCalledWith(
    expect.objectContaining({ verdict: { tag: "destructive", reason: "It deletes files." } }),
  );
  expect(await files.search("")).toBe("src/a.js");
});
