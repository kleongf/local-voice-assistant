import { readFile } from "node:fs/promises";
import type { FileChooser } from "@playwright/test";
import { type App, expect, test } from "./app";

const LONG_FILE = {
  name: "log.txt",
  mimeType: "text/plain",
  buffer: Buffer.from(
    Array.from({ length: 900 }, (_, n) =>
      n === 700 ? "The anchor was lost near Gotland." : `Day ${n}: calm sea and no wind.`,
    ).join("\n"),
  ),
};

async function newWorkspace(app: App, name: string): Promise<void> {
  await app.page.getByRole("button", { name: "New workspace" }).click();
  const box = app.page.getByRole("textbox", { name: "Workspace name" });
  await expect(box).toHaveValue("New workspace");
  await box.fill(name);
  await box.press("Enter");
  await expect(app.chat(name)).toBeVisible();
}

async function menu(app: App, title: string, ...items: string[]): Promise<void> {
  await app.chat(title).hover();
  await app.page.getByRole("button", { name: `Options for ${title}` }).click();
  for (const name of items) await app.page.getByRole("menuitem", { name, exact: true }).click();
}

async function choose(app: App, button: string, files: Parameters<FileChooser["setFiles"]>[0]) {
  const chooser = app.page.waitForEvent("filechooser");
  await app.page.getByRole("button", { name: button }).click();
  await (await chooser).setFiles(files);
}
test("a workspace gives its chats instructions and files, and survives a restart", async ({
  app,
}) => {
  await app.open();
  await newWorkspace(app, "Boats");
  await app.page.getByRole("textbox", { name: "Instructions" }).fill("Answer like a pirate.");
  await choose(app, "Add files", ["tests/files/harbour.pdf", "tests/files/garden.docx"]);
  await expect(app.page.getByText("Read in full")).toHaveCount(2);
  await choose(app, "Add files", LONG_FILE);
  await expect(app.page.getByText("Searched when you ask")).toBeVisible();

  await app.page.getByRole("button", { name: "New chat here" }).click();
  await expect(app.page.locator("main header")).toContainText("Boats");
  await app.send("show instructions");
  const answer = app.answers.last();
  await expect(answer).toContainText("Answer like a pirate.");
  await expect(answer).toContainText("42 crowns");
  await expect(answer).toContainText("tulips in October");
  await expect(answer).not.toContainText("Gotland");
  await expect(app.chat("Pretend title")).toBeVisible();
  await app.send("Where was the anchor lost?");
  await expect(app.answers.last()).toContainText("lost near Gotland");
  await expect(app.page.getByText("Read harbour.pdf, garden.docx, parts of log.txt")).toBeVisible();
  await app.close();

  await app.open();
  await app.chat("Boats").click();
  await expect(app.page.getByRole("textbox", { name: "Instructions" })).toHaveValue(
    "Answer like a pirate.",
  );
  await app.page.getByRole("button", { name: "Remove log.txt" }).click();
  await expect(app.page.getByText("log.txt")).toBeHidden();
});

test("chats can move between workspaces, and outlive them", async ({ app }) => {
  await app.open();
  await app.send("hello");
  await expect(app.chat("Pretend title")).toBeVisible();
  await newWorkspace(app, "Boats");
  await menu(app, "Pretend title", "Move to", "Boats");
  const inWorkspace = app.page.getByRole("region", { name: "Chats" });
  await expect(inWorkspace.getByRole("button", { name: /Pretend title/ })).toBeVisible();
  await app.page.getByRole("button", { name: "Chats in Boats" }).click();
  await expect(app.chat("Pretend title")).toBeHidden();
  await app.page.getByRole("button", { name: "Chats in Boats" }).click();

  await app.page.getByRole("button", { name: "Delete workspace" }).click();
  const dialog = app.page.getByRole("alertdialog");
  await expect(dialog).toContainText("Its chats are kept");
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(app.chat("Boats")).toBeHidden();
  await expect(app.chat("Pretend title")).toBeVisible();
});

test("chats can be archived, found, restored, and deleted", async ({ app }) => {
  await app.open();
  await app.send("tell me about rivers");
  await expect(app.chat("Pretend title")).toBeVisible();
  await expect(app.chat("Archived chats")).toBeHidden();

  await menu(app, "Pretend title", "Archive");
  await expect(app.chat("Pretend title")).toBeHidden();
  await app.page.getByRole("button", { name: "Undo" }).click();
  await expect(app.chat("Pretend title")).toBeVisible();

  await menu(app, "Pretend title", "Archive");
  await app.page.getByRole("searchbox").fill("rivers");
  await expect(app.page.getByRole("navigation")).toContainText("Archived");
  await app.page.getByRole("searchbox").fill("");
  await app.chat("Archived chats").click();
  await app.page.getByRole("button", { name: "Restore Pretend title" }).click();
  await expect(app.chat("Pretend title")).toBeVisible();

  await menu(app, "Pretend title", "Archive");
  await expect(app.chat("Pretend title")).toBeHidden();
  await app.chat("Archived chats").click();
  await app.page
    .getByRole("main")
    .getByRole("button", { name: /^Pretend title/ })
    .click();
  await app.send("and lakes?");
  await expect(app.chat("Pretend title")).toBeVisible();

  await menu(app, "Pretend title", "Archive");
  await app.chat("Archived chats").click();
  await app.page.getByRole("button", { name: "Delete Pretend title" }).click();
  await app.page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(app.page.getByText("Nothing here.")).toBeVisible();
});

test("files can be attached to a message by button, drop, and paste", async ({ app }) => {
  await app.open();
  const chips = app.page.getByRole("list", { name: "Files to send" }).getByRole("listitem");
  await choose(app, "Attach files", ["tests/files/harbour.pdf", "tests/files/scan.pdf"]);
  await expect(app.page.getByText("It may be a scan or a picture")).toBeVisible();
  await expect(chips).toHaveText(["harbour.pdf"]);

  const document = (await readFile("tests/files/garden.docx")).toString("base64");
  await app.messageBox.evaluate((box, content) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0));
    data.items.add(new File([bytes], "garden.docx"));
    for (const type of ["dragover", "drop"]) {
      box.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true }));
    }
    const pasted = new DataTransfer();
    pasted.items.add(new File(["let x = 1"], "code.js"));
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: pasted, bubbles: true }));
  }, document);
  await expect(chips).toHaveCount(3);
  await app.page.getByRole("button", { name: "Remove code.js" }).click();
  await expect(chips).toHaveCount(2);
  await expect(app.page.locator("[aria-busy=true]")).toHaveCount(0);

  await app.send("What does mooring cost?");
  await expect(chips).toHaveCount(0);
  await expect(app.page.getByRole("list", { name: "Attached files" })).toContainText("harbour.pdf");
  await expect(app.page.getByText(/^Read (harbour\.pdf|garden\.docx), /)).toBeVisible();
  await expect(app.answers.last()).toContainText("42 crowns");
  await expect(app.answers.last()).toContainText("tulips");
});

test("files wait with their own chat until they are sent", async ({ app }) => {
  await app.open();
  await app.send("hello");
  await expect(app.chat("Pretend title")).toBeVisible();
  await choose(app, "Attach files", "tests/files/harbour.pdf");
  const chips = app.page.getByRole("list", { name: "Files to send" });
  await expect(chips).toContainText("harbour.pdf");
  await app.page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(chips).toBeHidden();
  await app.chat("Pretend title").click();
  await expect(chips).toContainText("harbour.pdf");
});
