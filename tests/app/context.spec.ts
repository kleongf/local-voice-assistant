import { type App, expect, test } from "./app";

const markIn = (app: App) => app.page.getByRole("button", { name: "The model reads a summary" });
const meter = (app: App) => app.page.getByRole("button", { name: /^Context:/ });
const percent = async (app: App) =>
  Number(/\d+/.exec((await meter(app).getAttribute("aria-label"))!)![0]);
/**
 * About 2,000 tokens, so that three fill the chat but still fit. The pretend
 * model does not repeat them.
 */
const long = "count messages ".padEnd(6000, "lorem ipsum ");

test("a chat that fills up is summarized, and stays whole on screen", async ({ app }, info) => {
  await app.open();
  const empty = await percent(app);
  await app.send("My boat is called Kestrel.");
  await expect(app.answers.last()).toContainText("You said:");
  await expect(app.chat("Pretend title")).toBeVisible();
  await app.send(`first ${long}`);
  await expect(app.answers.last()).toContainText("I can see 3 messages.");
  await expect.poll(() => percent(app)).toBeGreaterThan(empty + 20);
  await app.send(`second ${long}`);
  await expect(app.answers.last()).toContainText("I can see 5 messages.");
  await app.send(`third ${long}`);
  await expect(markIn(app)).toBeVisible({ timeout: 20_000 });
  await markIn(app).click();
  await expect(app.page.getByText("The user is called Ada.")).toBeVisible();
  const words = app.page.locator("section").filter({ hasText: "Your messages, word for word" });
  await expect(words.getByText("My boat is called Kestrel.")).toBeVisible();
  await expect(app.page.getByText(/^first count/)).toBeVisible();
  await app.page.screenshot({ path: info.outputPath("summary.png") });

  await meter(app).click();
  await expect(app.page.getByText("Summary of earlier messages")).toBeVisible();
  await expect(app.page.getByText("Your older messages, word for word")).toBeVisible();
  await app.page.screenshot({ path: info.outputPath("context.png") });
  await expect(app.page.getByRole("button", { name: "Not enough to summarize" })).toBeDisabled();
  await app.page.keyboard.press("Escape");
  await app.send("show instructions");
  await expect(app.answers.last()).toContainText("The user is called Ada.");
  await expect(app.answers.last()).toContainText("My boat is called Kestrel.");

  await app.close();
  await app.open();
  await app.chat("Pretend title").click();
  await expect(markIn(app)).toBeVisible();
});

test("a chat can be summarized by hand", async ({ app }) => {
  await app.open();
  await app.send(long);
  await expect(app.answers).toHaveCount(1);
  await expect(app.chat("Pretend title")).toBeVisible();
  await app.send("hello");
  await expect(app.answers.last()).toContainText("You said: hello");
  await meter(app).click();
  const before = await percent(app);
  await app.page.getByRole("button", { name: "Summarize older messages now" }).click();
  await expect(app.page.getByRole("button", { name: "Summarizing…" })).toBeDisabled();
  await expect(app.page.getByRole("button", { name: "Not enough to summarize" })).toBeVisible();
  expect(await percent(app)).toBeLessThan(before - 20);
});

test("settings show the usage of each day", async ({ app }) => {
  await app.open();
  await app.send("hello");
  await expect(app.chat("Pretend title")).toBeVisible();
  await app.send("hello again");
  await expect(app.answers.last()).toContainText("You said: hello again");
  await app.page.getByRole("button", { name: "Settings", exact: true }).click();
  const usage = app.page.getByRole("region", { name: "Usage by day" });
  await expect(usage).toContainText("2 messages today");
  await usage.locator("[data-day]").last().hover();
  await expect(usage.locator("strong")).toHaveText("2 messages");
  await usage.getByRole("radio", { name: "Written" }).click();
  await expect(usage).toContainText(/[1-9]\d* tokens today/);
  await usage.getByRole("radio", { name: "Voice" }).click();
  await expect(usage).toContainText("Nothing in these days yet.");
  await usage.getByRole("radio", { name: "7 days" }).click();
  await usage.getByRole("radio", { name: "Messages" }).click();
  await usage.getByText("Show as a table").click();
  await expect(usage.getByRole("cell", { name: "2 messages" })).toBeVisible();
});
