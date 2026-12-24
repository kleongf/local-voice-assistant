import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type App, expect, test } from "./app";

async function twoChats(app: App): Promise<void> {
  await app.open();
  await app.send("tell me about rivers");
  await expect(app.chat("Pretend title")).toBeVisible();
  await rename(app, "Pretend title", "Rivers");
  await app.page.getByRole("button", { name: "New chat" }).click();
  await app.send("tell me about mountains");
  await expect(app.chat("Pretend title")).toBeVisible();
  await rename(app, "Pretend title", "Mountains");
}

async function rename(app: App, from: string, to: string): Promise<void> {
  await app.chat(from).hover();
  await app.page.getByRole("button", { name: `Options for ${from}` }).click();
  await app.page.getByRole("menuitem", { name: "Rename" }).click();
  const box = app.page.getByRole("textbox", { name: "Chat name" });
  await expect(box).toBeFocused();
  await box.fill(to);
  await box.press("Enter");
  await expect(app.chat(to)).toBeVisible();
}

test("chats, names, and drafts are there after a restart", async ({ app }) => {
  await twoChats(app);
  await app.messageBox.fill("half a thought");
  await app.chat("Rivers").click();
  await expect(app.answers.last()).toContainText("You said: tell me about rivers");
  await expect(app.messageBox).toHaveValue("");
  await app.messageBox.fill("another half");
  await app.chat("Mountains").click();
  await expect(app.messageBox).toHaveValue("half a thought");
  await app.close();

  await app.open();
  await expect(app.page.getByRole("navigation").getByRole("heading")).toHaveText([
    "Workspaces",
    "Today",
  ]);
  await app.chat("Mountains").click();
  await expect(app.answers.last()).toContainText("You said: tell me about mountains");
  await expect(app.messageBox).toHaveValue("half a thought");
  await app.chat("Rivers").click();
  await expect(app.messageBox).toHaveValue("another half");
});

test("a force quit keeps the answer so far and leaves nothing running", async ({ app }) => {
  await app.open();
  await app.send("answer slowly");
  await expect(app.answers.last()).toContainText("word40");
  const pids = (await readFile(join(app.dataFolder, "pids"), "utf8"))
    .trim()
    .split("\n")
    .map(Number);
  expect(pids).toHaveLength(3);
  app.electron.process().kill("SIGKILL");
  const running = () =>
    pids.filter((pid) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    });
  await expect.poll(running).toEqual([]);

  await app.open();
  await app.chat("answer slowly").click();
  await expect(app.page.getByText("You stopped this answer.")).toBeVisible();
  await expect(app.answers.last()).toContainText("word10");
  await app.send("are you there?");
  await expect(app.answers.last()).toContainText("You said: are you there?");
});

test("chats can be searched by their name and their messages", async ({ app }) => {
  await twoChats(app);
  const search = app.page.getByRole("searchbox", { name: "Search chats" });
  await search.fill("about riv");
  await expect(app.chat("Mountains")).toBeHidden();
  await expect(app.page.getByRole("navigation")).toContainText("tell me about rivers");
  await search.fill("mount");
  await expect(app.chat("Mountains")).toBeVisible();
  await search.fill('nothing "like* this');
  await expect(app.page.getByRole("heading", { name: "No chats found" })).toBeVisible();
  await search.press("Escape");
  await expect(app.chat("Rivers")).toBeVisible();
});

test("deleting a chat asks first", async ({ app }) => {
  await twoChats(app);
  const askToDelete = async () => {
    await app.chat("Mountains").hover();
    await app.page.getByRole("button", { name: "Options for Mountains" }).click();
    await app.page.getByRole("menuitem", { name: "Delete" }).click();
  };
  const dialog = app.page.getByRole("alertdialog");
  await askToDelete();
  await expect(dialog).toContainText("“Mountains” will be deleted from this Mac.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(app.chat("Mountains")).toBeVisible();

  await askToDelete();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(app.chat("Mountains")).toBeHidden();
  await expect(app.page.getByText("What can I help with?")).toBeVisible();
  await app.close();
  await app.open();
  await expect(app.chat("Rivers")).toBeVisible();
  await expect(app.chat("Mountains")).toBeHidden();
});

test("the sidebar can be hidden", async ({ app }) => {
  await app.open();
  await app.page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(app.page.getByRole("searchbox")).toBeHidden();
  await app.page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(app.page.getByRole("searchbox")).toBeVisible();
});
