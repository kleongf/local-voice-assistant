import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";

/**
 * One long run through the app with the real models, printing what it measures.
 * Set ASSISTANT_APP to the program inside a packaged .app to check that one.
 * Its data folder is new every time, so that includes the first launch.
 */

const SENTENCE = "Write a Python function that returns the first ten square numbers.";

let folder: string;
let app: App;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "assistant-real-"));
  app = new App(folder);
  const packaged = process.env.ASSISTANT_APP;
  const started = Date.now();
  await app.launch({
    args: packaged ? [] : [resolve(".")],
    ...(packaged && { executablePath: packaged }),
  });
  await expect(app.microphone).toBeEnabled();
  await expect(app.page.getByText("Loading the models.")).toBeHidden();
  console.log(`Ready after ${seconds(started)}`);
});

test.afterAll(async () => {
  await app.close();
  await rm(folder, { recursive: true, force: true });
});

const seconds = (since: number) => `${((Date.now() - since) / 1000).toFixed(2)} s`;

/** Send a message and wait for the whole answer. */
async function ask(text: string): Promise<string> {
  const before = await app.answers.count();
  const sent = Date.now();
  await app.send(text);
  await expect(app.answers).toHaveCount(before + 1);
  await expect(app.answers.last()).toContainText(/\S/);
  const firstWord = seconds(sent);
  await finished();
  const answer = await app.answers.last().innerText();
  console.log(`\n> ${text.slice(0, 90)}\nFirst word ${firstWord}, all ${seconds(sent)}\n${answer}`);
  return answer;
}

const finished = () => expect(app.page.getByRole("button", { name: "Send" })).toBeVisible();
const newChat = () => app.page.getByRole("button", { name: "New chat" }).click();

test("code, math, and general questions are answered and formatted", async () => {
  await ask("Write a Python function that checks whether a string is a palindrome.");
  await expect(app.answers.last().locator("pre code")).not.toHaveCount(0);
  await app.page.screenshot({ path: "test-results/real-code.png" });
  await expect(app.page.getByRole("navigation")).not.toContainText("Write a Python function that");

  await newChat();
  const roots = await ask("Solve x^2 - 5x + 6 = 0 and show the steps. Use LaTeX.");
  await expect(app.answers.last().locator(".katex")).not.toHaveCount(0);
  expect(roots).toMatch(/2/);
  expect(roots).toMatch(/3/);
  await app.page.screenshot({ path: "test-results/real-math.png" });

  await newChat();
  await ask("In two sentences, what is the difference between TCP and UDP?");
  expect(await ask("Which of the two does video calling usually use? One word.")).toMatch(/UDP/i);
});

test("a long chat is only read once", async () => {
  await newChat();
  const notes = Array.from(
    { length: 260 },
    (_, i) => `Item ${i}: the ${["red", "blue", "green"][i % 3]} box weighs ${(i * 37) % 101} kg.`,
  ).join("\n");
  await ask(`${notes}\n\nHow much does the box in item 7 weigh? Answer in one line.`);
  await ask("And item 8? Answer in one line.");
  await ask("And item 9? Answer in one line.");
});

test("thinking works, and an answer can be stopped", async () => {
  await newChat();
  await app.page.getByRole("button", { name: "Think first" }).click();
  await app.send("How many positive divisors does 360 have?");
  await expect(app.page.getByRole("button", { name: /Thinking|Thought/ })).toBeVisible();
  await app.page.waitForTimeout(3000);
  await app.messageBox.press("Escape");
  await expect(app.page.getByText("You stopped this answer.")).toBeVisible();
  await app.page.getByRole("button", { name: "Think first" }).click();
});

test("speech becomes text, and Enter sends it", async () => {
  const wav = join(folder, "speech.wav");
  execFileSync("say", ["-o", wav, "--file-format=WAVE", "--data-format=LEI16@48000", SENTENCE]);
  await app.hear(await readFile(wav));
  await newChat();
  await app.page.keyboard.press("Control+m");
  await expect(app.page.getByRole("button", { name: "Stop recording" })).toBeVisible();
  await app.page.waitForTimeout(5500);
  const stopped = Date.now();
  await app.page.keyboard.press("Control+m");
  await expect(app.microphone).toBeEnabled();
  console.log("Notices:", await app.page.locator("[data-sonner-toast]").allInnerTexts());
  await expect(app.messageBox).toHaveValue(/\w/, { timeout: 2000 });
  const heard = await app.messageBox.inputValue();
  console.log(`\nSaid:  ${SENTENCE}\nHeard: ${heard}\nAfter ${seconds(stopped)}`);
  expect(heard.toLowerCase()).toContain("python function");
  await app.page.keyboard.press("Enter");
  await expect(app.answers.last().locator("pre code")).not.toHaveCount(0);
  await finished();
});
