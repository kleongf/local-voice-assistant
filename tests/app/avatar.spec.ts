import { type App, expect, test } from "./app";

const avatar = (app: App) => app.page.getByRole("button", { name: /avatar, / });

/** Counts what is really drawn, without a special build of the app. */
async function countFrames(app: App): Promise<() => Promise<number>> {
  await app.page.evaluate(() => {
    const counter = window as unknown as { frames: number };
    counter.frames = 0;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { clear } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.clear = function (mask) {
      counter.frames++;
      clear.call(this, mask);
    };
  });
  return () => app.page.evaluate(() => (window as unknown as { frames: number }).frames);
}

/** A hidden window never gets the focus by itself. */
const focus = (app: App, name: "focus" | "blur") =>
  app.page.evaluate((event) => window.dispatchEvent(new Event(event)), name);

test("the avatar shows what the assistant is doing", async ({ app }, info) => {
  await app.open();
  await expect(avatar(app)).toHaveAccessibleName("Robot avatar, ready");
  await expect(avatar(app).locator("canvas")).toBeVisible();
  await app.page.waitForTimeout(500);
  await app.page.screenshot({ path: info.outputPath("welcome.png") });

  await expect(app.microphone).toBeEnabled();
  await app.microphone.click();
  await expect(avatar(app)).toHaveAccessibleName("Robot avatar, listening");
  await app.page.keyboard.press("Escape");
  await expect(avatar(app)).toHaveAccessibleName("Robot avatar, ready");

  await app.send("answer slowly");
  await expect(avatar(app)).toHaveAccessibleName(/thinking|answering/);
  await expect(avatar(app)).toHaveCount(1);
  await expect(avatar(app).locator("canvas")).toBeVisible();
  await app.page.waitForTimeout(500);
  await app.page.screenshot({ path: info.outputPath("answering.png") });
  await app.page.getByRole("button", { name: "Stop answering" }).click();
  await expect(avatar(app)).toHaveAccessibleName("Robot avatar, ready");
});

test("hiding the avatar is remembered", async ({ app }) => {
  await app.open();
  await expect(avatar(app).locator("canvas")).toBeVisible();
  await app.page.getByRole("button", { name: "Hide avatar" }).click();
  await expect(avatar(app)).toHaveCount(0);
  await expect(app.page.locator("canvas")).toHaveCount(0);
  await app.close();

  await app.open();
  await expect(app.microphone).toBeEnabled();
  await expect(avatar(app)).toHaveCount(0);
  await app.page.getByRole("button", { name: "Show avatar" }).click();
  await expect(avatar(app).locator("canvas")).toBeVisible();
});

test("the avatar reacts, and draws nothing in the background", async ({ app }) => {
  await app.open();
  await expect(avatar(app)).toHaveAccessibleName("Robot avatar, ready");
  await expect(avatar(app).locator("canvas")).toBeVisible();
  const frames = await countFrames(app);
  await focus(app, "focus");
  await expect.poll(frames).toBeGreaterThan(10);

  // Still after its last movement.
  await focus(app, "blur");
  await app.page.waitForTimeout(3000);
  const before = await frames();
  await app.page.waitForTimeout(1000);
  expect(await frames()).toBe(before);

  await avatar(app).click();
  await expect.poll(frames).toBeGreaterThan(before + 5);
});

test("the settings page changes the avatar", async ({ app }, info) => {
  await app.open();
  await app.page.getByRole("button", { name: "Settings", exact: true }).click();
  await app.page.getByRole("radio", { name: "Sunset" }).click();
  await app.page.getByRole("radio", { name: "Cat" }).click();
  await expect(avatar(app)).toHaveAccessibleName("Cat avatar, ready");
  await expect(avatar(app).locator("canvas")).toBeVisible();
  await app.page.waitForTimeout(500);
  await app.page
    .getByRole("switch", { name: "Show the avatar" })
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await app.page.screenshot({ path: info.outputPath("settings.png") });

  await app.page.getByRole("switch", { name: "Show the avatar" }).click();
  await expect(avatar(app)).toHaveCount(0);
  await app.page.keyboard.press("Shift+Meta+a");
  await expect(avatar(app)).toHaveCount(1);
  await app.page.getByRole("button", { name: "Done" }).click();
  await app.page.getByRole("button", { name: "Hide sidebar" }).click();
  await app.send("hello");
  await expect(app.answers.last()).toContainText("You said: hello");
  await expect(avatar(app).locator("canvas")).toBeVisible();
  await app.page.waitForTimeout(500);
  await app.page.screenshot({ path: info.outputPath("small.png") });
});
