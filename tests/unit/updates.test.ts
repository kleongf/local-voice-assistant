import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { SWAP } from "../../src/main/swap";
import { isNewer, readRelease } from "../../src/main/updates";

test("versions are compared by number", () => {
  expect(isNewer("0.1.10", "0.1.9")).toBe(true);
  expect(isNewer("0.2.0", "0.1.99")).toBe(true);
  expect(isNewer("0.1.9", "0.1.10")).toBe(false);
  expect(isNewer("0.1.9", "0.1.9")).toBe(false);
});

describe("readRelease", () => {
  const release = (changes: object) =>
    JSON.stringify({
      tag_name: "v0.1.12",
      body: "## What's Changed\n* Fix it by @me by @someone in https://github.com/a/b/pull/1\n\n**Full Changelog**: https://x",
      assets: [
        {
          name: "app.zip",
          size: 5,
          digest: `sha256:${"a".repeat(64)}`,
          browser_download_url: "https://x/app.zip",
        },
      ],
      ...changes,
    });

  test("finds the version, the download, and what is new", () => {
    expect(readRelease(release({}))).toEqual({
      version: "0.1.12",
      url: "https://x/app.zip",
      size: 5,
      sha256: "a".repeat(64),
      notes: ["Fix it by @me"],
    });
  });

  test("refuses one that cannot be checked", () => {
    expect(() => readRelease(release({ assets: [] }))).toThrow("not complete");
    expect(() =>
      readRelease(release({ assets: [{ name: "app.zip", size: 5, digest: null }] })),
    ).toThrow("not complete");
    expect(() => readRelease(release({ tag_name: "latest" }))).toThrow("not complete");
  });
});

/** An app is a folder here, and its program a script that writes down that it ran. */
describe("swapping the app", () => {
  const makeApp = (folder: string, script: string) => {
    mkdirSync(join(folder, "Contents/MacOS"), { recursive: true });
    const program = join(folder, "Contents/MacOS/App");
    writeFileSync(program, `#!/bin/sh\n${script}\n`);
    chmodSync(program, 0o755);
  };

  async function swap(newVersion: string) {
    const root = mkdtempSync(join(tmpdir(), "swap (1) "));
    const data = join(root, "data");
    const updates = join(data, "updates");
    const app = join(root, "Some App.app");
    const ran = join(root, "ran");
    mkdirSync(updates, { recursive: true });
    writeFileSync(join(data, "chats.db"), "my chats");
    makeApp(app, `echo old >> "${ran}"`);
    makeApp(join(updates, "new/Some App.app"), newVersion.replaceAll("ROOT", root));
    // Stands in for the "open" of macOS: open -n <app> <arguments>
    const tools = join(root, "tools");
    mkdirSync(tools);
    writeFileSync(
      join(tools, "open"),
      `#!/bin/sh\necho "$@" >> "${root}/opened"\n"$2/Contents/MacOS/App" &\n`,
    );
    chmodSync(join(tools, "open"), 0o755);

    const running = spawn("sleep", ["1"]);
    const done = promisify(execFile)(
      "/bin/sh",
      // prettier-ignore
      ["-c", SWAP, "update", String(running.pid), app, join(updates, "new/Some App.app"), updates, "2.0.0", "--env", "A=b c"],
      { env: { ...process.env, PATH: `${tools}${delimiter}${process.env.PATH}` } },
    ).then(
      () => 0,
      (error: { code: number }) => error.code,
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    // Nothing moves while the app still runs.
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(join(updates, "old.app"))).toBe(false);
    const code = await done;
    const read = (path: string) => readFileSync(join(root, path), "utf8").trim();
    const result = {
      code,
      ran: read("ran").split("\n"),
      opened: read("opened").split("\n"),
      chats: read("data/chats.db"),
      failed: existsSync(join(updates, "failed")) ? read("data/updates/failed") : null,
      program: read("Some App.app/Contents/MacOS/App"),
    };
    rmSync(root, { recursive: true });
    return result;
  }

  test.concurrent("opens the new version, which clears the old one away", async () => {
    const result = await swap('echo new >> "ROOT/ran"; rm -r "ROOT/data/updates"; sleep 2');
    expect(result).toMatchObject({ code: 0, ran: ["new"], failed: null, chats: "my chats" });
    expect(result.opened).toHaveLength(1);
    expect(result.opened[0]).toContain("Some App.app --env A=b c");
  });

  test.concurrent(
    "puts the old version and its chats back if the new one does not start",
    async () => {
      const result = await swap('echo new >> "ROOT/ran"; echo upgraded > "ROOT/data/chats.db"');
      expect(result).toMatchObject({
        code: 1,
        ran: ["new", "old"],
        failed: "2.0.0",
        chats: "my chats",
      });
      expect(result.program).toContain("echo old");
    },
    20_000,
  );
});
