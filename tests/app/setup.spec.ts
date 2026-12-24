import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./app";

test("the first launch shows the download, then the chat", async ({ app }) => {
  await app.open({ FAKE_DOWNLOAD: "waits halfway" });
  await expect(app.page.getByText("Downloading the models: 1.5 of 3.0 GB")).toBeVisible();
  await expect(app.page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  await writeFile(join(app.dataFolder, "finish-download"), "");
  await expect(app.page.getByText("What can I help with?")).toBeVisible();
});

test("a failed setup says why and can be tried again", async ({ app }) => {
  await app.open({ FAKE_DOWNLOAD: "fails once" });
  await expect(app.page.getByRole("alert")).toHaveText("This disk has 1.2 GB of free space.");
  await app.page.getByRole("button", { name: "Try again" }).click();
  await expect(app.page.getByText("What can I help with?")).toBeVisible();
  await app.send("hello");
  await expect(app.answers.last()).toContainText("You said: hello");
});

test("a message sent while the model loads is answered afterwards", async ({ app }) => {
  await app.open({ FAKE_LOADING_SECONDS: "2" });
  await expect(app.page.getByText("Loading the models. You can already type.")).toBeVisible();
  await app.send("hello");
  await expect(app.page.getByText("Waiting for the model to load")).toBeVisible();
  await expect(app.answers.last()).toContainText("You said: hello");
  await expect(app.page.getByText("Loading the models.")).toBeHidden();
});

test("a model that cannot load says why", async ({ app }) => {
  await app.open({ FAKE_CHAT_ERROR: "The model files are damaged." });
  await expect(app.page.getByRole("alert")).toContainText("The model files are damaged.");
});
