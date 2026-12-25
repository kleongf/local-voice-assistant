import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type App, expect, test } from "../app/app";

const NAME = "Local Voice Assistant";
const BUILT = resolve(`dist/mac-arm64/${NAME}.app`);
const run = (program: string, ...args: string[]) =>
  execFileSync(program, args, { encoding: "utf8" }).trim();

const plist = (app: string) => join(app, "Contents/Info.plist");
const versionOf = (app: string) =>
  existsSync(plist(app))
    ? run("plutil", "-extract", "CFBundleShortVersionString", "raw", plist(app))
    : null;

/** The app's own processes, without its helpers. */
function processes(app: string): number[] {
  return run("ps", "-axww", "-o", "pid=,command=")
    .split("\n")
    .filter((line) => line.includes(`${app}/Contents/MacOS/`))
    .map((line) => parseInt(line));
}

/** Runs the real app through a real update, in a folder of its own. */
async function update(app: App, change?: (newApp: string) => void) {
  // The real path, because macOS reports processes with it.
  const root = run("realpath", mkdtempSync(join(tmpdir(), "assistant-update-")));
  const installed = join(root, `${NAME}.app`);
  const newer = join(root, "newer", `${NAME}.app`);
  run("mkdir", join(root, "newer"));
  // Copies made with -c take no space until they are changed.
  run("cp", "-Rc", BUILT, installed);
  run("cp", "-Rc", BUILT, newer);
  run("plutil", "-replace", "CFBundleShortVersionString", "-string", "9.0.0", plist(newer));
  change?.(newer);
  run("codesign", "--force", "--deep", "--sign", "-", newer);
  const zip = join(root, "app.zip");
  run("ditto", "-c", "-k", "--keepParent", newer, zip);
  rmSync(newer, { recursive: true });
  const content = readFileSync(zip);
  const digest = createHash("sha256").update(content).digest("hex");

  const server = createServer((request, response) => {
    if (request.url === "/zip") return void response.end(content);
    const { port } = server.address() as AddressInfo;
    const asset = {
      name: "app.zip",
      size: content.length,
      digest: `sha256:${digest}`,
      browser_download_url: `http://127.0.0.1:${port}/zip`,
    };
    response.end(JSON.stringify({ tag_name: "v9.0.0", body: "", assets: [asset] }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));

  await app.launch({
    executablePath: join(installed, "Contents/MacOS", NAME),
    env: {
      ASSISTANT_SCRIPTS: resolve("tests/fakes"),
      ASSISTANT_PYTHON: "python3",
      ASSISTANT_RELEASES: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    },
  });
  await app.send("remember this chat");
  await expect(app.answers.last()).toContainText("remember this chat");
  const [first] = processes(installed);
  const card = app.page.getByRole("region", { name: "Update", exact: true });
  await card.getByRole("button", { name: "Update" }).click();
  const clean = async () => {
    server.close();
    for (const pid of processes(installed)) process.kill(pid);
    await expect.poll(() => processes(installed)).toEqual([]);
    rmSync(root, { recursive: true, force: true });
  };
  return { installed, first, clean };
}

test("one click replaces the app, and the new version opens with the same chats", async ({
  app,
}) => {
  const { installed, first, clean } = await update(app);
  try {
    await expect.poll(() => versionOf(installed)).toBe("9.0.0");
    // The new version clears the old one away once its window works.
    await expect.poll(() => existsSync(join(app.dataFolder, "updates"))).toBe(false);
    const now = processes(installed);
    expect(now).toHaveLength(1);
    expect(now[0]).not.toBe(first);
    run("codesign", "--verify", "--deep", "--strict", installed);
  } finally {
    await clean();
  }
  // Only one copy can use the data folder, so look once that one has closed.
  await app.launch({
    executablePath: join(BUILT, "Contents/MacOS", NAME),
    env: { ASSISTANT_SCRIPTS: resolve("tests/fakes"), ASSISTANT_PYTHON: "python3" },
  });
  await expect(app.page.getByRole("navigation")).toContainText("Pretend title");
});

test("a version that does not start is replaced by the one before", async ({ app }) => {
  const before = versionOf(BUILT);
  const { installed, clean } = await update(app, (newApp) =>
    writeFileSync(join(newApp, "Contents/MacOS", NAME), "#!/bin/sh\nexit 1\n"),
  );
  try {
    await expect.poll(() => versionOf(installed)).toBe("9.0.0");
    await expect.poll(() => versionOf(installed)).toBe(before);
    await expect.poll(() => processes(installed)).toHaveLength(1);
    await expect.poll(() => existsSync(join(app.dataFolder, "updates"))).toBe(false);
  } finally {
    await clean();
  }
});
