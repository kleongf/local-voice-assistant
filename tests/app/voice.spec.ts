import type { Page } from "@playwright/test";
import { type App, expect, test } from "./app";

// Longer than the 0.3 seconds that tell a hold from a click.
const HOLD_MS = 900;
const SPOKEN = "words from the microphone";

const recording = (app: App) => app.page.getByRole("button", { name: "Stop recording" });

async function openAndWait(app: App, env?: Record<string, string>): Promise<void> {
  await app.open(env);
  await expect(app.microphone).toBeEnabled();
}

/** The beep has a gap in it, so give it time to be heard. */
const listen = (page: Page) => page.waitForTimeout(HOLD_MS);

test("click to start, click to stop", async ({ app }) => {
  await openAndWait(app);
  await app.microphone.click();
  await expect(recording(app)).toContainText("0:01");
  await recording(app).click();
  await expect(app.messageBox).toHaveValue(SPOKEN);
  await expect(app.messageBox).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(app.answers.last()).toContainText(`You said: ${SPOKEN}`);
});

test("hold the button, and let go somewhere else", async ({ app }) => {
  await openAndWait(app);
  await app.microphone.hover();
  await app.page.mouse.down();
  await expect(recording(app)).toBeVisible();
  await listen(app.page);
  await app.page.mouse.move(300, 200);
  await app.page.mouse.up();
  await expect(app.messageBox).toHaveValue(SPOKEN);
});

test("tap Control+M to start and to stop, then press Enter to send", async ({ app }) => {
  await openAndWait(app);
  await app.page.keyboard.press("Control+m");
  await expect(recording(app)).toBeVisible();
  await listen(app.page);
  await app.page.keyboard.press("Control+m");
  await expect(app.messageBox).toHaveValue(SPOKEN);
  await app.page.keyboard.press("Enter");
  await expect(app.answers.last()).toContainText(`You said: ${SPOKEN}`);
});

for (const first of ["m", "Control"]) {
  test(`hold Control+M, and let go of ${first} first`, async ({ app }) => {
    await openAndWait(app);
    await app.page.keyboard.down("Control");
    await app.page.keyboard.down("m");
    // The system repeats a key that is held down.
    await app.page.keyboard.down("m");
    await expect(recording(app)).toBeVisible();
    await listen(app.page);
    await app.page.keyboard.up(first);
    await app.page.keyboard.up(first === "m" ? "Control" : "m");
    await expect(app.messageBox).toHaveValue(SPOKEN);
  });
}

test("Enter finishes a recording without sending it", async ({ app }) => {
  await openAndWait(app);
  await app.page.keyboard.press("Control+m");
  await expect(recording(app)).toBeVisible();
  await listen(app.page);
  await app.page.keyboard.press("Enter");
  await expect(app.messageBox).toHaveValue(SPOKEN);
  await expect(app.page.getByText("What can I help with?")).toBeVisible();
});

test("Escape throws a recording away", async ({ app }) => {
  await openAndWait(app);
  await app.microphone.click();
  await expect(recording(app)).toBeVisible();
  await listen(app.page);
  await app.page.keyboard.press("Escape");
  await expect(recording(app)).toBeHidden();
  await app.page.waitForTimeout(500);
  await expect(app.messageBox).toHaveValue("");
});

test("the button works with the keyboard alone", async ({ app }) => {
  await openAndWait(app);
  await app.microphone.focus();
  await app.page.keyboard.down("Space");
  await expect(recording(app)).toBeVisible();
  await listen(app.page);
  await app.page.keyboard.up("Space");
  await expect(app.messageBox).toHaveValue(SPOKEN);
});

test("the text goes in at the cursor", async ({ app }) => {
  await openAndWait(app);
  await app.messageBox.fill("before after");
  for (let i = 0; i < " after".length; i++) await app.messageBox.press("ArrowLeft");
  await app.page.keyboard.press("Control+m");
  await expect(recording(app)).toBeVisible();
  await listen(app.page);
  await app.page.keyboard.press("Control+m");
  await expect(app.messageBox).toHaveValue(`before ${SPOKEN} after`);
  await app.page.keyboard.type("!");
  await expect(app.messageBox).toHaveValue(`before ${SPOKEN}! after`);
});

test("switching chats while words are being written down does not mix them up", async ({ app }) => {
  await openAndWait(app, { FAKE_TRANSCRIBING_SECONDS: "1.5" });
  await app.send("first chat");
  await expect(app.chat("Pretend title")).toBeVisible();
  await app.microphone.click();
  await expect(recording(app)).toBeVisible();
  await listen(app.page);
  await recording(app).click();
  await app.page.getByRole("button", { name: "New chat" }).click();
  await expect(app.page.getByText("Your words are waiting in the chat")).toBeVisible();
  await expect(app.messageBox).toHaveValue("");
  await app.chat("Pretend title").click();
  await expect(app.messageBox).toHaveValue(SPOKEN);
});

test("a refused microphone is explained", async ({ app }) => {
  await openAndWait(app);
  await app.electron.evaluate(({ session }) => {
    session.defaultSession.setPermissionRequestHandler((_page, _name, allow) => allow(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
  });
  await app.microphone.click();
  await expect(app.page.getByText("not allowed to use the microphone")).toBeVisible();
  await expect(app.page.getByRole("button", { name: "Open settings" })).toBeVisible();
  await expect(app.microphone).toBeEnabled();
});
