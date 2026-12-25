import { existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { type App, expect, test } from "./app";

const FAKES = resolve("tests/fakes/update");

const open = (app: App, release: string) =>
  app.open({
    ASSISTANT_GH: join(FAKES, "gh"),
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

test("a damaged download is refused", async ({ app }) => {
  await open(app, "9.9.9");
  await card(app).getByRole("button", { name: "Update" }).click();
  await expect(card(app).getByRole("alert")).toHaveText("The download was damaged. Try again.");
  expect(existsSync(join(app.dataFolder, "updates"))).toBe(false);
});

test("says so when there is nothing new, or no sign-in", async ({ app }) => {
  await open(app, "0.0.1");
  await settings(app);
  await part(app).getByRole("button", { name: "Check now" }).click();
  await expect(part(app)).toContainText("This was the newest version at");
  await expect(card(app)).toBeHidden();
  await app.close();

  await open(app, "signed-out");
  await settings(app);
  // The check at the start says nothing.
  await expect(part(app).getByRole("button", { name: "Check now" })).toBeEnabled();
  await expect(part(app).getByRole("alert")).toBeHidden();
  await part(app).getByRole("button", { name: "Check now" }).click();
  await expect(part(app).getByRole("alert")).toContainText("gh auth login");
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
