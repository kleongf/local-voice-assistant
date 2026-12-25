import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";
import { makeProject } from "../trial/project";

/** The real model works on a project through the window. */

let data: string;
let folder: string;
let app: App;

test.beforeAll(async () => {
  data = await mkdtemp(join(tmpdir(), "assistant-real-"));
  folder = await mkdtemp(join(tmpdir(), "assistant-shop-"));
  await makeProject(folder, {
    "src/price.js": `import { config } from "./config.js";

export const roundCents = (amount) => Math.round(amount * 100) / 100;
export const addTax = (amount) => roundCents(amount * (1 - config.taxRate));
export const formatMoney = (amount) => "$" + amount.toFixed(2);
`,
  });
  app = new App(data);
  const packaged = process.env.ASSISTANT_APP;
  await app.launch({
    args: packaged ? [] : [resolve(".")],
    ...(packaged && { executablePath: packaged }),
    // As if opened from the Finder, where Node is not on the path.
    env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  });
  await expect(app.microphone).toBeEnabled();
  await expect(app.page.getByText("Loading the models.")).toBeHidden();
  await app.electron.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, folder);
  await app.page.getByRole("button", { name: "New workspace" }).click();
  await app.page.getByRole("button", { name: "Choose folder" }).click();
  await app.page.getByRole("button", { name: "New chat here" }).click();
});

test.afterAll(async () => {
  await app.close();
  await rm(data, { recursive: true, force: true });
  await rm(folder, { recursive: true, force: true });
});

test("finds and fixes a bug in Auto, and undoes it", async () => {
  const file = join(folder, "src/price.js");
  const before = await readFile(file, "utf8");
  await app.page.getByRole("radio", { name: "Debug", exact: true }).click();
  await app.page.getByRole("radio", { name: "Auto", exact: true }).click();
  const started = Date.now();
  await app.send("The tests fail. Find out why and fix it.");
  const allow = app.page.getByRole("button", { name: "Run it" });
  const send = app.page.getByRole("button", { name: "Send" });
  await expect(app.page.getByRole("button", { name: "Stop answering" })).toBeVisible();
  while (!(await send.isVisible())) {
    if (await allow.isVisible()) {
      console.log(
        `It asks: ${await app.page.getByRole("group", { name: "Allow this?" }).innerText()}`,
      );
      await allow.click();
    }
    await app.page.waitForTimeout(300);
  }
  console.log(`After ${((Date.now() - started) / 1000).toFixed(1)} s`);
  console.log(await app.page.locator("[data-message-id]").last().innerText());
  await app.page.screenshot({ path: "test-results/real-project.png" });
  expect(await readFile(file, "utf8")).toContain("1 + config.taxRate");
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(app.page.getByText("Undone")).toBeVisible();
  expect(await readFile(file, "utf8")).toBe(before);
});
