import { expect, test } from "./app";

test("Enter sends, Shift+Enter starts a new line, and the answer appears", async ({ app }) => {
  await app.open();
  await expect(app.messageBox).toBeFocused();
  await app.page.keyboard.type("first line");
  await app.page.keyboard.press("Shift+Enter");
  await app.page.keyboard.type("second line");
  await expect(app.messageBox).toHaveValue("first line\nsecond line");
  await app.page.keyboard.press("Enter");
  await expect(app.answers.last()).toContainText("You said: first line second line");
  await expect(app.messageBox).toHaveValue("");
  await expect(app.chat("Pretend title")).toBeVisible();
});

test("Enter with nothing typed sends nothing", async ({ app }) => {
  await app.open();
  await app.messageBox.press("Enter");
  await app.messageBox.fill("   ");
  await app.messageBox.press("Enter");
  await expect(app.page.getByText("What can I help with?")).toBeVisible();
});

test("a suggestion fills the message box", async ({ app }) => {
  await app.open();
  await app.page.getByRole("button", { name: /TCP and UDP/ }).click();
  await expect(app.messageBox).toHaveValue("What is the difference between TCP and UDP?");
});

test("the model sees the earlier messages of its own chat only", async ({ app }) => {
  await app.open();
  await app.send("hello");
  await expect(app.answers.last()).toContainText("You said: hello");
  await app.send("count messages");
  await expect(app.answers.last()).toContainText("I can see 3 messages.");
  await app.page.keyboard.press("Meta+n");
  await expect(app.page.getByText("What can I help with?")).toBeVisible();
  await app.send("count messages");
  await expect(app.answers.last()).toContainText("I can see 1 messages.");
});

for (const how of ["the button", "Escape"]) {
  test(`an answer can be stopped with ${how}, and written again`, async ({ app }) => {
    await app.open();
    await app.send("answer slowly");
    await expect(app.answers.last()).toContainText("word5");
    // Enter must not disturb an answer that is still being written.
    await app.messageBox.fill("next question");
    await app.messageBox.press("Enter");
    await expect(app.messageBox).toHaveValue("next question");
    if (how === "Escape") await app.messageBox.press("Escape");
    else await app.page.getByRole("button", { name: "Stop answering" }).click();
    await expect(app.page.getByText("You stopped this answer.")).toBeVisible();
    await expect(app.answers.last()).toContainText("word5");
    await expect(app.answers.last()).not.toContainText("word200");
    await expect(app.messageBox).toHaveValue("next question");

    await app.page.getByRole("button", { name: "Answer again" }).click();
    await expect(app.page.getByText("You stopped this answer.")).toBeHidden();
    await expect(app.answers).toHaveCount(1);
    await expect(app.answers.last()).toContainText("word5");
  });
}

test("math, code, tables, and links are formatted, and nothing unsafe runs", async ({ app }) => {
  await app.open();
  const outside: string[] = [];
  app.page.on("request", (request) => {
    if (!/^(app|blob|data):/.test(request.url())) outside.push(request.url());
  });
  await app.send("show formatting");
  const answer = app.answers.last();
  await expect(answer.getByText("Always check the result.")).toBeVisible();

  await expect(answer.locator(".katex-display")).toHaveCount(1);
  await expect(answer.locator(".katex")).toHaveCount(4);
  await expect(answer).toContainText("It costs $5 and $10 to check.");
  await expect(answer.locator("table tbody tr")).toHaveCount(2);
  await expect(answer.locator("ol li").first()).toHaveText("Factor the left side.");

  const code = answer.locator("pre code");
  await expect(code).toContainText("# $5 stays");
  const colors = () =>
    code
      .locator("span")
      .evaluateAll((all) => new Set(all.map((s) => getComputedStyle(s).color)).size);
  await expect.poll(colors).toBeGreaterThan(3);

  await expect(answer).toContainText("<script>window.hacked = true</script> tag does nothing.");
  expect(await app.page.evaluate(() => "hacked" in window)).toBe(false);
  await expect(answer).toContainText("[Image: a chart]");
  await expect(answer.locator("img")).toHaveCount(0);

  await app.electron.evaluate(({ shell }) => {
    shell.openExternal = (url) => {
      (globalThis as { opened?: string }).opened = url;
      return Promise.resolve();
    };
  });
  await answer.getByRole("link", { name: "the article" }).click();
  await expect
    .poll(() => app.electron.evaluate(() => (globalThis as { opened?: string }).opened))
    .toBe("https://example.com/article");
  await expect(answer).toBeVisible();
  expect(outside).toEqual([]);
});

test("an answer and a code block can be copied", async ({ app }) => {
  await app.open();
  await app.send("show formatting");
  const copied = () => app.electron.evaluate(({ clipboard }) => clipboard.readText());
  await app.page.getByRole("button", { name: "Copy answer" }).click();
  await expect.poll(copied).toContain("## Solving the equation");
  await app.answers
    .last()
    .getByRole("button", { name: /copy code/i })
    .click();
  await expect.poll(copied).toMatch(/^def solve\(/);
});

test("thinking is optional, folds away, and is remembered", async ({ app }) => {
  await app.open();
  await app.page.getByRole("button", { name: "Think first" }).click();
  await app.send("a hard question");
  await expect(app.answers.last()).toContainText("You said: a hard question");
  const thoughts = app.page.getByText("First I look at the question.");
  await expect(thoughts).toBeHidden();
  await app.page.getByRole("button", { name: /Thought for/ }).click();
  await expect(thoughts).toBeVisible();
  await app.close();
  await app.open();
  await expect(app.page.getByRole("button", { name: "Think first" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("the wait before a long answer shows progress", async ({ app }) => {
  await app.open();
  await app.send("read slowly");
  await expect(app.page.getByText(/Reading: [3-9]0%/)).toBeVisible();
  await expect(app.answers.last()).toContainText("You said: read slowly");
});

test("an answer that reaches the length limit says so", async ({ app }) => {
  await app.open();
  await app.send("cut off");
  await expect(app.page.getByRole("alert")).toContainText("reached the length limit");
});

test("the chat model restarts after a crash", async ({ app }) => {
  await app.open();
  await app.send("crash now");
  await expect(app.page.getByRole("alert")).toContainText("It is restarting, so try again.");
  await app.send("are you back?");
  await expect(app.answers.last()).toContainText("You said: are you back?");
});

test("a second chat waits its turn", async ({ app }) => {
  await app.open();
  await app.send("answer slowly");
  await expect(app.answers.last()).toContainText("word3");
  await app.page.getByRole("button", { name: "New chat" }).click();
  await app.send("second question");
  await expect(app.page.getByText("Waiting for the answer in another chat")).toBeVisible();
  await app.chat("answer slowly").click();
  await app.page.getByRole("button", { name: "Stop answering" }).click();
  // It may already have been answered and named.
  await app.page.getByRole("button", { name: /^(second question|Pretend title)$/ }).click();
  await expect(app.answers.last()).toContainText("You said: second question");
});
