import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { delimiter, join, resolve } from "node:path";
import { type App, expect, test } from "./app";

const FAKES = resolve("tests/fakes/update");

const ZIP = Buffer.alloc(10_000, "new version");

/** Pretends to be GitHub, with one release to download. */
const github = createServer((request, response) => {
  const [, version, wanted] = request.url!.split("/");
  if (wanted === "zip") {
    response.write(ZIP.subarray(0, 5_000));
    setTimeout(() => response.end(ZIP.subarray(5_000)), 1_000);
    return;
  }
  if (version === "none") return void response.writeHead(404).end();
  const content = version === "9.9.9" ? "something else" : ZIP;
  response.end(
    JSON.stringify({
      tag_name: `v${version}`,
      body: "## What's Changed\n* Add web search by @someone in https://github.com/a/b/pull/9\n",
      assets: [
        {
          name: "app.zip",
          size: ZIP.length,
          digest: `sha256:${createHash("sha256").update(content).digest("hex")}`,
          browser_download_url: `${address()}/${version}/zip`,
        },
      ],
    }),
  );
});
const address = () => `http://127.0.0.1:${(github.address() as AddressInfo).port}`;

test.beforeAll(() => new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve)));
test.afterAll(() => void github.close());

const open = (app: App, release: string) =>
  app.open({
    // Port 9 is closed, as if there were no internet.
    ASSISTANT_RELEASES: release === "offline" ? "http://127.0.0.1:9" : `${address()}/${release}`,
    PATH: `${FAKES}${delimiter}${process.env.PATH}`,
    FAKE_RELEASE: release,
  });
const card = (app: App) => app.page.getByRole("region", { name: "Update", exact: true });
const part = (app: App) => app.page.getByRole("region", { name: "Updates" });
const settings = (app: App) =>
  app.page.getByRole("button", { name: "Settings", exact: true }).click();
/** Whether the app wanted to close, which is only noted down. */
const restarts = (app: App) =>
  app.electron.evaluate(() => (globalThis as { quitting?: boolean }).quitting === true);

async function watchForRestart(app: App) {
  await app.electron.evaluate(({ app: electron }) => {
    const quit = electron.quit.bind(electron);
    electron.quit = () => {
      (globalThis as { quitting?: boolean }).quitting = true;
      // The next time is the end of the test.
      electron.quit = quit;
    };
  });
}

test("an update is offered, and can be read about and cancelled", async ({ app }) => {
  await open(app, "9.0.0");
  await expect(card(app)).toContainText("Version 9.0.0");
  await settings(app);
  await expect(part(app)).toContainText("Add web search");
  await card(app).getByRole("button", { name: "Update" }).click();
  await expect(card(app).getByRole("progressbar")).toBeVisible();
  await card(app).getByRole("button", { name: "Cancel" }).click();
  await expect(card(app).getByRole("button", { name: "Update" })).toBeVisible();
  expect(existsSync(join(app.dataFolder, "updates"))).toBe(false);
});

test("a restart waits for the answer, and for an unsent file", async ({ app }) => {
  await open(app, "9.0.0");
  await watchForRestart(app);
  await app.send("answer slowly");
  const stop = app.page.getByRole("button", { name: "Stop answering" });
  await expect(stop).toBeVisible();
  await card(app).getByRole("button", { name: "Update" }).click();
  await expect(card(app)).toContainText("Restarts when");
  await app.page.locator("input[type=file]").first().setInputFiles("tests/files/version-1.sql");
  await expect(app.page.getByText("version-1.sql")).toBeVisible();
  expect(await restarts(app)).toBe(false);

  await stop.click();
  await expect(stop).toBeHidden();
  await app.page.waitForTimeout(1_500);
  expect(await restarts(app)).toBe(false);

  await app.page.getByRole("button", { name: "Remove version-1.sql" }).click();
  await expect.poll(() => restarts(app)).toBe(true);
  await expect(card(app)).toContainText("Restarting…");
});

test("clears away the version before, and says if an update did not start", async ({ app }) => {
  const updates = join(app.dataFolder, "updates");
  const resources = join(updates, "old.app/Contents/Resources");
  mkdirSync(resources, { recursive: true });
  // The smallest archive that Electron takes for a folder: sizes, then the names in it.
  const names = '{"files":{"a.js":{"size":0,"offset":"0"}}}'.padEnd(44);
  const sizes = Buffer.alloc(16);
  [4, names.length + 8, names.length + 4, names.length].forEach((size, index) =>
    sizes.writeUInt32LE(size, index * 4),
  );
  writeFileSync(join(resources, "app.asar"), Buffer.concat([sizes, Buffer.from(names)]));
  writeFileSync(join(updates, "failed"), "9.0.0\n");

  await open(app, "9.0.0");
  await expect.poll(() => existsSync(updates)).toBe(false);
  await settings(app);
  await expect(part(app).getByRole("alert")).toContainText("Version 9.0.0 did not start");
  // It is not offered again by itself, but can be asked for.
  await expect(card(app)).toBeHidden();
  await part(app).getByRole("button", { name: "Check now" }).click();
  await expect(card(app)).toContainText("Version 9.0.0");
});

test("a damaged download is refused", async ({ app }) => {
  await open(app, "9.9.9");
  await card(app).getByRole("button", { name: "Update" }).click();
  await expect(card(app).getByRole("alert")).toHaveText("The download was damaged. Try again.");
  expect(existsSync(join(app.dataFolder, "updates"))).toBe(false);
});

test("says so when there is nothing new, or no connection", async ({ app }) => {
  await open(app, "0.0.1");
  await settings(app);
  await part(app).getByRole("button", { name: "Check now" }).click();
  await expect(part(app)).toContainText("This was the newest version at");
  await expect(card(app)).toBeHidden();
  await app.close();

  await open(app, "none");
  await settings(app);
  await part(app).getByRole("button", { name: "Check now" }).click();
  await expect(part(app)).toContainText("This was the newest version at");
  await app.close();

  await open(app, "offline");
  await settings(app);
  // The check at the start says nothing.
  await expect(part(app).getByRole("button", { name: "Check now" })).toBeEnabled();
  await expect(part(app).getByRole("alert")).toBeHidden();
  await part(app).getByRole("button", { name: "Check now" }).click();
  await expect(part(app).getByRole("alert")).toContainText("Check your connection");
});

test("does not look by itself when that is turned off", async ({ app }) => {
  await open(app, "9.0.0");
  await settings(app);
  await part(app).getByRole("switch", { name: "Look for updates by itself" }).click();
  await app.close();
  await open(app, "9.0.0");
  await expect(app.messageBox).toBeVisible();
  await app.page.waitForTimeout(1_000);
  await expect(card(app)).toBeHidden();
});
