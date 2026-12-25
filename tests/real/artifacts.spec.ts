import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";

/** Does the real model use its file tools when it should, and only then? */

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
  const src = await app.page.locator("aside iframe").getAttribute("src");
  // The panel adds its colors after a #.
  const url = src!.split("#")[0];
  const found = (await (await fetch(`${url}/data`)).json()) as { name: string; content: string };
  console.log(`--- ${found.name}\n${found.content}\n---`);
  return found;
}

test("a document is made, and then changed", async () => {
  await app.makeFile.click();
  await ask("Make me a short packing checklist for a weekend hike as a document.");
  expect(await cards().count()).toBeGreaterThan(0);
  const before = await file();
  await ask("Add sunscreen SPF 50 to the checklist.");
  const after = await file();
  expect(after.name).toBe(before.name);
  expect(after.content).toContain("SPF 50");
  await app.page.screenshot({ path: "test-results/real-document.png" });
});

test("a script is saved when a file is asked for", async () => {
  await newChat();
  await app.makeFile.click();
  await ask("Save a Python script as a file that renames all .jpeg files in a folder to .jpg.");
  expect(await cards().count()).toBeGreaterThan(0);
  expect((await file()).name).toMatch(/\.py$/);
});

test("a PDF or an artifact is made as a document, not refused", async () => {
  for (const question of [
    "Create a summary PDF of how rainbows form and save it as an artifact.",
    "Make an artifact with a public URL that explains how tides work.",
  ]) {
    await newChat();
    await app.makeFile.click();
    await ask(question);
    expect(await cards().count()).toBeGreaterThan(0);
    expect((await file()).name).toMatch(/\.(md|html)$/);
  }
});

test("a web page is made", async () => {
  await newChat();
  await app.makeFile.click();
  await ask("Build a small web page with a tip calculator.");
  expect(await cards().count()).toBeGreaterThan(0);
  expect((await file()).name).toMatch(/\.html$/);
  await app.page.screenshot({ path: "test-results/real-page.png" });
});

for (const question of [
  "Write a Python function that checks whether a string is a palindrome.",
  "Show me how to debounce a search box in JavaScript.",
  "What is the capital of Australia?",
  "Build a small web page with a tip calculator.",
  "Save a Python script as a file that renames all .jpeg files in a folder to .jpg.",
]) {
  test(`stays in the chat: ${question}`, async () => {
    await newChat();
    await ask(question);
    expect(await cards().count()).toBe(0);
  });
}
