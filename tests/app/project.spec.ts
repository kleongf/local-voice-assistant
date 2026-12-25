import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { type App, expect, test } from "./app";

async function problems({ page }: App): Promise<string[]> {
  await page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page }).setLegacyMode().analyze();
  return violations.flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.html}`));
}

/** Opens the app with a workspace that has a small project. */
async function openProject(app: App): Promise<string> {
  const folder = join(app.dataFolder, "..", `project-${Date.now()}-${Math.random()}`);
  await mkdir(folder);
  writeFileSync(join(folder, "hello.txt"), "Helo\n");
  await app.open();
  await app.electron.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, folder);
  await app.page.getByRole("button", { name: "New workspace" }).click();
  await app.page.getByRole("button", { name: "Choose folder" }).click();
  await expect(app.page.getByText(folder)).toBeVisible();
  await app.page.getByRole("button", { name: "New chat here" }).click();
  return join(folder, "hello.txt");
}

const text = (file: string) => readFileSync(file, "utf8");
const button = (app: App, name: string) => app.page.getByRole("button", { name, exact: true });
const pick = (app: App, name: string) => app.page.getByRole("radio", { name, exact: true }).click();

test("asks before each change and command, and can undo the answer", async ({ app }, info) => {
  const file = await openProject(app);
  await app.send("fix the greeting");
  await expect(app.page.getByLabel("Change", { exact: true })).toContainText("+Hello");
  await expect(app.page.getByRole("img", { name: "Waiting for you" })).toBeVisible();
  await app.page.screenshot({ path: info.outputPath("asking.png") });
  expect(await problems(app)).toEqual([]);
  expect(text(file)).toBe("Helo\n");
  await button(app, "Allow").click();
  await expect(button(app, "Run it")).toBeVisible();
  expect(text(file)).toBe("Hello\n");
  await button(app, "Run it").click();
  await expect(app.answers.last()).toContainText("I am done.");

  const changed = app.page.getByRole("region", { name: "Changed files" });
  await expect(changed).toContainText("hello.txt");
  await app.page.screenshot({ path: info.outputPath("changed.png") });
  await button(app, "Undo").click();
  await expect(changed).toContainText("Undone");
  expect(text(file)).toBe("Helo\n");
});

test("Auto goes ahead, but stops at a destructive command", async ({ app }, info) => {
  const file = await openProject(app);
  await pick(app, "Auto");
  await app.send("fix the greeting");
  await expect(app.answers.last()).toContainText("I am done.");
  expect(text(file)).toBe("Hello\n");

  await app.send("clean up");
  await expect(app.page.getByText("May be destructive.")).toBeVisible();
  await app.page.emulateMedia({ colorScheme: "dark" });
  expect(await problems(app)).toEqual([]);
  await app.page.screenshot({ path: info.outputPath("destructive.png") });
  expect(existsSync(file)).toBe(true);
  // Other chats go on in the meantime.
  await app.page.getByRole("button", { name: "New chat", exact: true }).click();
  await app.send("hello there");
  await expect(app.answers.last()).toContainText("You said: hello there");

  await app.chat("Pretend title").first().click();
  // Either of the two chats can be the first.
  await button(app, "Don’t allow")
    .waitFor({ timeout: 3_000 })
    .catch(() => app.chat("Pretend title").last().click());
  await button(app, "Don’t allow").click();
  await expect(app.page.getByText("Not allowed")).toBeVisible();
  expect(existsSync(file)).toBe(true);
});

test("Plan changes nothing, and its button starts the work", async ({ app }) => {
  const file = await openProject(app);
  await pick(app, "Plan");
  await app.send("just change it");
  await expect(app.page.getByText("Did not work")).toBeVisible();
  expect(text(file)).toBe("Helo\n");
  await button(app, "Build this").click();
  await expect(app.page.getByRole("radio", { name: "Build", exact: true })).toBeChecked();
  await expect(app.page.getByText("Build this plan.")).toBeVisible();
});

test("a step that waits when the app closes is never done", async ({ app }) => {
  const file = await openProject(app);
  await pick(app, "Auto");
  await app.send("clean up");
  await expect(button(app, "Run it")).toBeVisible();
  await app.close();
  await app.open();
  await app.chat("clean up").click();
  await expect(app.page.getByText("Stopped", { exact: true })).toBeVisible();
  await expect(button(app, "Run it")).toHaveCount(0);
  await expect(app.page.getByRole("radio", { name: "Auto", exact: true })).toBeChecked();
  expect(existsSync(file)).toBe(true);
});

test("a command can be allowed from now on, and taken back", async ({ app }, info) => {
  await openProject(app);
  await app.send("write the report");
  await expect(app.page.getByText("Not sure if destructive.")).toBeVisible();
  await app.page.screenshot({ path: info.outputPath("always.png") });
  await button(app, "Always allow").click();
  await expect(app.answers.last()).toContainText("I am done.");
  await app.send("write the report again");
  await expect(app.answers).toHaveCount(2);
  await expect(app.answers.last()).toContainText("I am done.");

  await app.page.getByTitle("Open the workspace “New workspace”").click();
  const list = app.page.getByRole("list", { name: "Commands that run without asking" });
  await expect(list).toContainText("node report.js");
  expect(await problems(app)).toEqual([]);
  await app.page.screenshot({ path: info.outputPath("list.png") });
  await button(app, "Ask again before node report.js").click();
  await expect(list).toBeHidden();
});

test("the text box keeps its controls on one row, as icons when it is narrow", async ({
  app,
}, info) => {
  await openProject(app);
  const root = app.page.locator(".text-box");
  await button(app, "Hide sidebar").click();
  const names = root.locator(".name");
  for (const [place, wide] of [
    ["project", true],
    ["project", false],
    ["chat", false],
    ["chat", true],
  ] as const) {
    await app.page.setViewportSize({ width: wide ? 1200 : 520, height: 700 });
    if (place === "chat") await button(app, "New chat").click();
    await expect(names.first()).toBeVisible({ visible: wide });
    const controls = root.locator("button, [role=radio]");
    const boxes = await controls.evaluateAll((all) =>
      all.map((one) => {
        const { top, height, right } = one.getBoundingClientRect();
        return { middle: Math.round(top + height / 2), right };
      }),
    );
    expect(new Set(boxes.map(({ middle }) => middle)).size).toBe(1);
    const edge = await root.evaluate((box) => box.getBoundingClientRect().right);
    expect(Math.max(...boxes.map(({ right }) => right))).toBeLessThanOrEqual(edge);
    // They keep their names for screen readers.
    await expect(button(app, "Think first")).toBeVisible();
    await expect(app.page.getByRole("radio", { name: "Auto", exact: true })).toBeVisible();
    await app.page.screenshot({
      path: info.outputPath(`${place}-${wide ? "wide" : "narrow"}.png`),
    });
  }
});

test("an ordinary chat has a terminal too", async ({ app }, info) => {
  await app.open();
  await app.send("count the lines");
  await expect(button(app, "Run it")).toBeVisible();
  await expect(button(app, "Always allow")).toHaveCount(0);
  await app.page.screenshot({ path: info.outputPath("ordinary.png") });
  expect(await problems(app)).toEqual([]);
  await pick(app, "Auto");
  await button(app, "Run it").click();
  // The first command only counts. This one writes, so Auto stops at it.
  await expect(app.page.getByText(/echo three/).first()).toBeVisible();
  await button(app, "Run it").click();
  await expect(app.answers.last()).toContainText("I am done.");
  await expect(app.page.getByRole("region", { name: "Changed files" })).toContainText("new.txt");
  await expect(button(app, "Show in Finder")).toBeVisible();
});
