import { type App, expect, test } from "./app";

const openSettings = (app: App) =>
  app.page.getByRole("button", { name: "Settings", exact: true }).click();
const color = (app: App, name: string) =>
  app.page.evaluate(
    (property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(),
    name,
  );
const isDark = (app: App) =>
  app.page.evaluate(() => document.documentElement.classList.contains("dark"));

test("mode, colors, and text size apply at once and survive a restart", async ({ app }) => {
  await app.open();
  await openSettings(app);
  await app.page.getByRole("radio", { name: "Dark" }).click();
  await app.page.getByRole("radio", { name: "Rose" }).click();
  await app.page.getByRole("radio", { name: "Large" }).click();
  const check = async () => {
    await expect(app.messageBox).toHaveCSS("font-size", "16px");
    expect(await isDark(app)).toBe(true);
    expect(await color(app, "--hue")).toBe("5");
    // Decides the look of menus and artifacts too.
    expect(await app.electron.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");
  };
  await app.page.getByRole("button", { name: "Done" }).click();
  await check();
  await app.close();
  await app.open();
  await check();
});

test("a custom color can be chosen with the slider", async ({ app }) => {
  await app.open();
  await openSettings(app);
  await app.page.getByRole("radio", { name: "Custom" }).click();
  const slider = app.page.getByRole("slider", { name: "Custom color" });
  await slider.focus();
  await slider.press("Home");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("1");
  expect(await color(app, "--hue")).toBe("1");
  await expect
    .poll(() => app.page.evaluate(async () => (await window.assistant.getSettings()).customHue))
    .toBe(1);
});

test("a shortcut can be changed, refused, and reset", async ({ app }) => {
  await app.open();
  await expect(app.microphone).toBeEnabled();
  await openSettings(app);
  const microphone = app.page.getByRole("button", { name: /^Shortcut for Microphone/ });
  await microphone.click();
  await app.page.keyboard.press("Meta+n");
  await expect(app.page.getByRole("alert")).toContainText("can’t use ⌘");
  await app.page.keyboard.press("Control+j");
  await expect(microphone).toHaveText("⌃J");

  const newChat = app.page.getByRole("button", { name: /^Shortcut for New chat/ });
  await newChat.click();
  await app.page.keyboard.press("Control+j");
  await expect(app.page.getByRole("alert")).toContainText("already used for “Microphone”");
  await app.page.keyboard.press("Escape");
  await expect(newChat).toHaveText("⌘N");

  await app.page.getByRole("button", { name: "Done" }).click();
  await expect(app.page.getByText("⌃J")).toBeVisible();
  await app.page.keyboard.press("Control+m");
  await expect(app.page.getByRole("button", { name: "Record your voice" })).toBeVisible();
  await app.page.keyboard.press("Control+j");
  await expect(app.page.getByRole("button", { name: "Stop recording" })).toBeVisible();
  await app.page.keyboard.press("Escape");

  await openSettings(app);
  await app.page.getByRole("button", { name: "Reset the shortcut for Microphone" }).click();
  await expect(microphone).toHaveText("⌃M");
});

test("the other shortcuts work, and settings give back the open chat", async ({ app }) => {
  await app.open();
  await app.send("tell me about rivers");
  await expect(app.chat("Pretend title")).toBeVisible();
  await app.messageBox.fill("half a thought");
  await app.page.keyboard.press("Meta+Comma");
  await expect(app.page.getByRole("heading", { name: "Appearance" })).toBeVisible();
  await app.page.keyboard.press("Meta+Comma");
  await expect(app.answers.last()).toContainText("You said: tell me about rivers");
  await expect(app.messageBox).toHaveValue("half a thought");

  await openSettings(app);
  await app.chat("Pretend title").click();
  await expect(app.answers.last()).toBeVisible();

  const search = app.page.getByRole("searchbox");
  await app.page.keyboard.press("Meta+b");
  await expect(search).toBeHidden();
  await app.page.keyboard.press("Meta+k");
  await expect(search).toBeFocused();
  await app.page.keyboard.press("Shift+Meta+t");
  await expect(app.page.getByRole("button", { name: "Think first" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const before = await isDark(app);
  await app.page.keyboard.press("Shift+Meta+l");
  expect(await isDark(app)).toBe(!before);
  await app.page.keyboard.press("Meta+n");
  await expect(app.page.getByText("What can I help with?")).toBeVisible();
});

test("Command+Enter can send, so that Enter starts a new line", async ({ app }) => {
  await app.open();
  await openSettings(app);
  await app.page.getByRole("radio", { name: "⌘ Enter" }).click();
  await app.page.getByRole("switch", { name: "Show keys under the text box" }).click();
  await app.page.getByRole("button", { name: "Done" }).click();
  await expect(app.page.getByText("tap or hold to talk")).toBeHidden();
  await app.messageBox.fill("one");
  await app.messageBox.press("Enter");
  await app.messageBox.pressSequentially("two");
  await expect(app.messageBox).toHaveValue("one\ntwo");
  await app.messageBox.press("Meta+Enter");
  await expect(app.answers.last()).toContainText("You said: one");
});

test("an open artifact takes on the palette", async ({ app }) => {
  await app.open();
  await app.page.setViewportSize({ width: 1280, height: 760 });
  await app.page.evaluate(() => window.assistant.changeSettings({ palette: "forest" }));
  await app.page.reload();
  await app.makeFile.click();
  await app.send("make notes");
  const root = app.page.frameLocator("iframe").locator("html");
  await expect(root).toHaveAttribute("style", /--hue: 155/);
});

/** Text on the surfaces it is used on. WCAG asks for 4.5. */
const PAIRS = [
  ["ink", "surface page field accent-tint hover-2"],
  ["ink-2", "surface page field hover hover-2 line-strong"],
  ["ink-3", "surface page field hover hover-2 accent-tint"],
  ["accent-ink", "surface page accent-tint hover-2"],
  ["accent-2-ink", "surface accent-2-tint"],
  ["on-accent", "accent-fill"],
  ["red-ink", "surface"],
].flatMap(([text, surfaces]) => surfaces!.split(" ").map((surface) => [text!, surface] as const));

test("text is readable in every palette and at every custom hue", async ({ app }) => {
  await app.open();
  await expect(app.messageBox).toBeVisible();
  const tooFaint = await app.page.evaluate((pairs) => {
    const root = document.documentElement;
    const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
    const probe = document.body.appendChild(document.createElement("i"));
    const luminance = (variable: string) => {
      probe.style.color = `var(--${variable})`;
      context.fillStyle = getComputedStyle(probe).color;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
    };
    const found: string[] = [];
    for (const dark of [false, true]) {
      root.classList.toggle("dark", dark);
      for (let hue = -10; hue < 360; hue += 10) {
        // The first round is the gray palette.
        root.style.setProperty("--tint", hue < 0 ? "0" : "1");
        root.style.setProperty("--hue", String(hue));
        root.style.setProperty("--hue-2", String(hue));
        for (const [text, surface] of pairs) {
          const [low, high] = [luminance(text), luminance(surface)].sort((a, b) => a - b);
          const contrast = (high! + 0.05) / (low! + 0.05);
          if (contrast < 4.5) {
            found.push(
              `${text} on ${surface}, ${dark ? "dark" : "light"} ${hue}: ${contrast.toFixed(2)}`,
            );
          }
        }
      }
    }
    return found;
  }, PAIRS);
  expect(tooFaint).toEqual([]);
});
