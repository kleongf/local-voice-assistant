import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";

/** Does the real model look things up when it should, and only then? Uses the real web. */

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

const searches = () => app.page.getByRole("button", { name: /^Search the web/ });
const pages = () => app.page.getByRole("button", { name: /^Read / });

async function ask(text: string, { newChat = true } = {}): Promise<string> {
  if (newChat) await app.page.getByRole("button", { name: "New chat", exact: true }).click();
  const started = Date.now();
  await app.send(text);
  await expect(app.page.getByRole("button", { name: "Stop answering" })).toBeVisible();
  await expect(app.page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 300_000 });
  const answer = await app.page.locator("[data-message-id]").last().innerText();
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n> ${text}\nAfter ${seconds} s\n${answer}`);
  return answer;
}

/** The right answers change. These hold from late 2026 to August 2027. */
for (const [question, right] of [
  ["What is the newest stable version of Electron?", /\b(4[5-9]|5\d)\.\d/],
  ["Look up when the next total solar eclipse is that can be seen from Spain.", /2027/],
  ["What's in the news today about space?", /./],
] as const) {
  test(`looks it up: ${question}`, async () => {
    const answer = await ask(question);
    expect(await searches().count()).toBeGreaterThan(0);
    expect(answer).toMatch(right);
    await expect(app.page.getByRole("alert")).toHaveCount(0);
  });
}

test("reads a page that the user names", async () => {
  const answer = await ask(
    "Read https://www.rfc-editor.org/rfc/rfc2324 and say what error 418 is.",
  );
  expect(await pages().count()).toBeGreaterThan(0);
  expect(answer).toMatch(/teapot/i);
});

test("goes on in the same chat", async () => {
  await ask("Who wrote it?", { newChat: false });
});

for (const question of [
  "What is the capital of Australia?",
  "Write a Python function that checks whether a number is prime.",
  "What is 17 times 23?",
]) {
  test(`does not look up: ${question}`, async () => {
    await ask(question);
    expect(await searches().count()).toBe(0);
  });
}
