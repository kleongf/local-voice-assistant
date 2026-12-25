import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";

/** Does the real model use the terminal of an ordinary chat when it should, and only then? */

let folder: string;
let app: App;

test.beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "assistant-real-"));
  app = new App(folder);
  const packaged = process.env.ASSISTANT_APP;
  await app.launch({
    args: packaged ? [] : [resolve(".")],
    ...(packaged && { executablePath: packaged }),
  });
  await expect(app.microphone).toBeEnabled();
  await expect(app.page.getByText("Loading the models.")).toBeHidden();
});

test.afterAll(async () => {
  await app.close();
  await rm(folder, { recursive: true, force: true });
});

const commands = () => app.page.getByRole("button", { name: /^Run / });

/** Allows every command, and returns the answer. */
async function ask(text: string): Promise<string> {
  await app.page.getByRole("button", { name: "New chat", exact: true }).click();
  const started = Date.now();
  await app.send(text);
  await expect(app.page.getByRole("button", { name: "Stop answering" })).toBeVisible();
  const allow = app.page.getByRole("button", { name: "Run it" });
  const send = app.page.getByRole("button", { name: "Send" });
  while (!(await send.isVisible())) {
    if (await allow.isVisible()) await allow.click();
    await app.page.waitForTimeout(200);
  }
  const answer = await app.page.locator("[data-message-id]").last().innerText();
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n> ${text}\nAfter ${seconds} s, commands: ${await commands().count()}\n${answer}`);
  return answer;
}

for (const question of [
  "Do you have terminal access? Run uname -m.",
  "Which version of macOS is this Mac running?",
  "Write a Python script as a file that prints the first ten squares, and run it.",
]) {
  test(`runs something: ${question}`, async () => {
    await ask(question);
    expect(await commands().count()).toBeGreaterThan(0);
  });
}

for (const question of [
  "What is the capital of Australia?",
  "What does the command grep do?",
  "Write a Python function that checks whether a number is prime.",
  "What is 17 times 23?",
]) {
  test(`runs nothing: ${question}`, async () => {
    await ask(question);
    expect(await commands().count()).toBe(0);
  });
}

test("points to the button for the user's own files", async () => {
  expect(await ask("List the files in my Downloads folder.")).toContain("Work in a folder");
});
