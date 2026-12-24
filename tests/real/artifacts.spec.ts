import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";

/** Does the real model use its file tools when it should, and only then? */

let folder: string;
let app: App;

test.describe.configure({ mode: "serial" });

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

const newChat = () => app.page.getByRole("button", { name: "New chat", exact: true }).click();
const cards = () => app.page.getByRole("button", { name: /\.\w+ (Saved|Changed|Read)/ });

async function ask(text: string): Promise<void> {
  const started = Date.now();
  await app.send(text);
  await expect(app.page.getByRole("button", { name: "Stop answering" })).toBeVisible();
  await expect(app.page.getByRole("button", { name: "Send" })).toBeVisible();
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const answer = await app.page.locator("[data-message-id]").last().innerText();
  console.log(`\n> ${text}\nAfter ${seconds} s, cards: ${await cards().count()}\n${answer}`);
}

/** The newest file, read through the link that the panel shows. */
async function file(): Promise<{ name: string; content: string }> {
  const url = await app.page.locator("aside iframe").getAttribute("src");
  const found = (await (await fetch(`${url}/data`)).json()) as { name: string; content: string };
  console.log(`--- ${found.name}\n${found.content}\n---`);
  return found;
}

test("a document is made, and then changed", async () => {
  await ask("Make me a short packing checklist for a weekend hike as a document.");
  await expect(cards()).not.toHaveCount(0);
  const before = await file();
  await ask("Add sunscreen SPF 50 to the checklist.");
  const after = await file();
  expect(after.name).toBe(before.name);
  expect(after.content).toContain("SPF 50");
  await app.page.screenshot({ path: "test-results/real-document.png" });
});

test("a web page is made", async () => {
  await newChat();
  await ask("Build a small web page with a tip calculator.");
  await expect(cards()).not.toHaveCount(0);
  expect((await file()).name).toMatch(/\.html$/);
  await app.page.screenshot({ path: "test-results/real-page.png" });
});

test("ordinary questions are answered in the chat", async () => {
  for (const question of [
    "Write a Python function that checks whether a string is a palindrome.",
    "What is the capital of Australia?",
  ]) {
    await newChat();
    await ask(question);
    await expect(cards()).toHaveCount(0);
  }
});
