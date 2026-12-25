import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { existsSync, readdirSync, readlinkSync, realpathSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { type RestorePoint, RestorePoints } from "../../src/main/project/restore";

let root: string;
let folder: string;
let points: RestorePoints;
let point: RestorePoint;

const put = (path: string, text: string) => writeFileSync(join(folder, path), text);
const get = (path: string) => readFileSync(join(folder, path), "utf8");

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "assistant-restore-")));
  folder = join(root, "project");
  mkdirSync(join(folder, "src"), { recursive: true });
  put("a.txt", "a");
  put("src/b.txt", "b");
  symlinkSync("a.txt", join(folder, "link"));
  points = new RestorePoints(join(root, "restore"));
  point = await points.start("one", folder);
});

afterEach(() => rmSync(root, { recursive: true }));

async function step(work: () => void): Promise<void> {
  await point.before();
  work();
  await point.after();
}

test("puts back what was changed, deleted, and added", async () => {
  await step(() => {
    put("a.txt", "changed");
    rmSync(join(folder, "src"), { recursive: true });
    unlinkSync(join(folder, "link"));
  });
  await step(() => {
    mkdirSync(join(folder, "new/deep"), { recursive: true });
    put("new/deep/c.txt", "c");
  });
  expect(point.changes).toEqual([
    { path: "a.txt", kind: "changed" },
    { path: "link", kind: "deleted" },
    { path: "new/deep/c.txt", kind: "added" },
    { path: "src/b.txt", kind: "deleted" },
  ]);
  await points.undo("one");
  expect([get("a.txt"), get("src/b.txt")]).toEqual(["a", "b"]);
  expect(readlinkSync(join(folder, "link"))).toBe("a.txt");
  expect(existsSync(join(folder, "new"))).toBe(false);
});

test("a file that ends up as it was has not changed", async () => {
  await step(() => put("a.txt", "changed"));
  await step(() => put("a.txt", "a"));
  expect(point.changes).toEqual([]);
});

test("the user's own edits during the answer survive", async () => {
  await step(() => put("a.txt", "changed"));
  put("src/b.txt", "mine");
  put("mine.txt", "mine");
  await step(() => put("src/b.txt", "mine, then changed"));
  await points.undo("one");
  expect([get("a.txt"), get("src/b.txt"), get("mine.txt")]).toEqual(["a", "mine", "mine"]);
});

test("nothing is undone once a file has changed again", async () => {
  await step(() => {
    put("a.txt", "changed");
    put("src/b.txt", "changed");
  });
  put("src/b.txt", "mine");
  await expect(points.undo("one")).rejects.toThrow("changed since: src/b.txt");
  expect([get("a.txt"), get("src/b.txt")]).toEqual(["changed", "mine"]);
});

test("does not follow a folder that became a link out of the project", async () => {
  await step(() => unlinkSync(join(folder, "src/b.txt")));
  rmSync(join(folder, "src"), { recursive: true });
  mkdirSync(join(root, "outside"));
  symlinkSync(join(root, "outside"), join(folder, "src"));
  await expect(points.undo("one")).rejects.toThrow("Nothing was undone");
  expect(readdirSync(join(root, "outside"))).toEqual([]);
});

test("keeps only the newest answers", async () => {
  await step(() => put("a.txt", "changed"));
  for (let index = 0; index < 20; index++) {
    point = await points.start(`later ${index}`, folder);
    await step(() => put("a.txt", String(index)));
  }
  expect(readdirSync(join(root, "restore"))).toHaveLength(20);
  await expect(points.undo("one")).rejects.toThrow("too old");
});
