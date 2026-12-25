import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "./app";

test("a file is made, shown beside the chat, and updated where it is open", async ({ app }) => {
  await app.open();
  await app.makeFile.click();
  await app.send("make notes");
  await expect(app.page.getByText(/Writing a file: about \d+ words/)).toBeVisible();
  const card = app.page.getByRole("button", { name: /^notes\.md Saved/ });
  await expect(card).toBeVisible();
  await expect(app.answers.last()).toContainText("The file is ready.");

  const shown = () => app.page.frameLocator('iframe[title="notes.md"]');
  await expect(shown().getByRole("heading", { name: "Trip notes" })).toBeVisible();
  await expect(shown().locator(".katex")).toHaveCount(1);

  const items = shown().getByRole("listitem");
  await expect(items.first()).toHaveCSS("list-style-type", "disc");
  await expect(items.last()).toHaveCSS("list-style-type", "none");

  // The same link on its own, as in a browser.
  const src = await app.page.locator('iframe[title="notes.md"]').getAttribute("src");
  // The panel adds the palette, which a copied link leaves out.
  const url = src!.split("#")[0]!;
  const opened = app.electron.waitForEvent("window");
  await app.electron.evaluate(({ BrowserWindow }, address) => {
    const alone = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
    void alone.loadURL(address);
  }, url);
  const page = await opened;
  await expect(page.getByText("Pack the tent")).toBeVisible();
  await expect(page).toHaveTitle("notes.md");
  // Changing it works without the switch, which has turned itself off.
  await expect(app.makeFile).toHaveAttribute("aria-pressed", "false");
  await app.send("change notes");
  await expect(page.getByText("Pack the canoe")).toBeVisible();
  await expect(shown().getByText("Pack the canoe")).toBeVisible();
  await expect(page.getByText("Pack the tent")).toBeHidden();
  await page.close();

  await app.page.getByRole("button", { name: "Copy link for this computer" }).click();
  await expect.poll(() => app.electron.evaluate(({ clipboard }) => clipboard.readText())).toBe(url);
  await app.page.getByRole("button", { name: "Close artifact" }).click();
  await expect(app.page.locator("iframe")).toHaveCount(0);

  await app.close();
  await app.open();
  await app.chat("Pretend title").click();
  await app.page.getByRole("button", { name: /^notes\.md Saved/ }).click();
  await expect(shown().getByText("Pack the canoe")).toBeVisible();
});

test("a web page works, but cannot reach the internet or the app", async ({ app }) => {
  await app.open();
  const outside: string[] = [];
  app.page.on("request", (request) => {
    if (!/^(app|blob|data|http:\/\/127\.0\.0\.1)/.test(request.url())) outside.push(request.url());
  });
  await app.makeFile.click();
  await app.send("make a page");
  const page = app.page
    .frameLocator('iframe[title="counter.html"]')
    .frameLocator('iframe[title="counter.html"]');
  // Mouse clicks do not reach a frame inside a frame while the window is hidden.
  await page.getByRole("button", { name: "Count" }).dispatchEvent("click");
  await expect(page.getByText("Clicked 1")).toBeVisible();
  await expect(page.getByText("Blocked: internet, app")).toBeVisible();
  await page.getByRole("button", { name: "Leave" }).dispatchEvent("click");
  await expect(page.getByText("Clicked 1")).toBeHidden();
  expect(outside).toEqual([]);
});

test("stopping while a file is being written makes no file", async ({ app }) => {
  await app.open();
  await app.makeFile.click();
  await app.send("make notes slowly");
  await expect(app.page.getByText(/Writing a file/)).toBeVisible();
  await app.page.getByRole("button", { name: "Stop answering" }).click();
  await expect(app.page.getByText("You stopped this answer.")).toBeVisible();
  await expect(app.page.getByRole("button", { name: /notes\.md/ })).toHaveCount(0);
});

test("without the switch, what the model writes stays in the chat", async ({ app }, info) => {
  await app.open();
  await app.send("make a page");
  // Says so, because the model might claim that it made a file.
  const code = app.page.getByText(/<!doctype html><button/);
  await expect(code).toBeVisible();
  await expect(app.page.getByText(/^Not saved as a file/)).toBeVisible();
  await expect(app.page.getByRole("button", { name: /counter\.html/ })).toHaveCount(0);
  await expect(app.page.locator("iframe")).toHaveCount(0);
  await app.send("make notes");
  await expect(app.answers.last().getByRole("heading", { name: "Trip notes" })).toBeVisible();
  await app.page.screenshot({ path: info.outputPath("in-the-chat.png") });

  // Each chat has its own switch.
  await app.page.keyboard.press("Shift+Meta+f");
  await expect(app.makeFile).toHaveAttribute("aria-pressed", "true");
  await app.page.screenshot({ path: info.outputPath("switch.png") });
  await app.page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(app.makeFile).toHaveAttribute("aria-pressed", "false");
  await app.chat("Pretend title").click();
  await expect(app.makeFile).toHaveAttribute("aria-pressed", "true");
  await app.page.getByRole("button", { name: "Answer again" }).click();
  await expect(app.page.getByRole("button", { name: /^notes\.md Saved/ })).toBeVisible();
});

test("a file gets a public link, which follows changes", async ({ app }) => {
  // A pretend cloud, which keeps what the app uploads.
  const uploads: { path: string; key: string; name: string; content: string }[] = [];
  const cloud = createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => (body += part.toString()));
    request.on("end", () => {
      const { name, content } = JSON.parse(body) as { name: string; content: string };
      uploads.push({ path: request.url!, key: request.headers.authorization!, name, content });
      response.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => cloud.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${(cloud.address() as AddressInfo).port}`;
    await writeFile(join(app.dataFolder, "cloud.json"), JSON.stringify({ url, token: "secret" }));
    await app.open();
    await app.makeFile.click();
    await app.send("make notes");
    await expect(
      app.page.getByRole("button", { name: /^notes\.md Saved · Public link/ }),
    ).toBeVisible();
    const shown = app.page.frameLocator('iframe[title="notes.md"]');
    await expect(shown.getByRole("heading", { name: "Trip notes" })).toBeVisible();
    expect(uploads).toMatchObject([{ key: "Bearer secret", name: "notes.md" }]);
    await app.page.getByRole("button", { name: "Copy public link" }).click();
    await expect
      .poll(() => app.electron.evaluate(({ clipboard }) => clipboard.readText()))
      .toBe(url + uploads[0]!.path);

    await app.send("change notes");
    await expect.poll(() => uploads.at(-1)!.content).toContain("Pack the canoe");
    expect(uploads.at(-1)!.path).toBe(uploads[0]!.path);
  } finally {
    cloud.closeAllConnections();
    cloud.close();
  }
});
