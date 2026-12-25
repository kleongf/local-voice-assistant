import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./app";

async function problems(page: Page): Promise<string[]> {
  // Text that is fading in has too little contrast for a moment.
  await page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page })
    .setLegacyMode()
    // A best practice, not a WCAG rule: open menus sit outside the page's
    // landmarks, and move the focus into themselves.
    .disableRules(["region"])
    .analyze();
  return violations.flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.html}`));
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the ${colorScheme} theme is readable and labelled`, async ({ app }, info) => {
    await app.open();
    await app.page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const check = async (name: string) => {
      expect.soft(await problems(app.page), name).toEqual([]);
      await app.page.screenshot({ path: info.outputPath(`${name}.png`) });
    };
    await expect(app.microphone).toBeEnabled();
    await check("welcome");
    await app.page.getByRole("button", { name: /^Context:/ }).click();
    await check("context");
    await app.page.keyboard.press("Escape");

    await app.page.getByRole("button", { name: "Think first" }).click();
    await app.send("show formatting");
    await expect(app.chat("Pretend title")).toBeVisible();
    await app.page.getByRole("button", { name: /Thought for/ }).click();
    await check("answer");

    await app.send("cut off");
    await expect(app.page.getByRole("alert")).toBeVisible();
    await app.microphone.click();
    await expect(app.page.getByRole("button", { name: "Stop recording" })).toBeVisible();
    await check("recording");
    await app.page.keyboard.press("Escape");

    await app.chat("Pretend title").hover();
    await app.page.getByRole("button", { name: "Options for Pretend title" }).click();
    await check("menu");
    await app.page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(app.page.getByRole("alertdialog")).toBeVisible();
    await check("dialog");
    await app.page.getByRole("button", { name: "Cancel" }).click();

    await app.page.getByRole("button", { name: "New workspace" }).click();
    await app.page.getByRole("textbox", { name: "Workspace name" }).fill("Sailing course");
    await app.page
      .getByRole("textbox", { name: "Instructions" })
      .fill("I’m studying for the coastal skipper exam. Use metric units.");
    const files = app.page.locator("main input[type=file]");
    await files.setInputFiles(["tests/files/harbour.pdf", "package-lock.json"]);
    await expect(app.page.getByText("Searched when you ask")).toBeVisible();
    await check("workspace");
    await app.page.getByRole("button", { name: "New chat here" }).click();
    await files.setInputFiles("tests/files/garden.docx");
    await expect(app.page.locator("[aria-busy=false]")).toBeVisible();
    await app.send("When do I plant the tulips?");
    await expect(app.page.getByText("Read harbour.pdf, garden.docx")).toBeVisible();
    await files.setInputFiles("tests/files/harbour.pdf");
    await expect(app.page.getByRole("button", { name: "Remove harbour.pdf" })).toBeVisible();
    await expect(app.page.locator("[aria-busy=true]")).toHaveCount(0);
    await check("workspace chat");
    await app.chat("Pretend title").first().hover();
    await app.page.getByRole("button", { name: "Options for Pretend title" }).first().click();
    await app.page.getByRole("menuitem", { name: "Move to" }).hover();
    await expect(app.page.getByRole("menu")).toHaveCount(2);
    await check("move menu");
    await app.page.keyboard.press("Escape");
    await app.page.keyboard.press("Escape");
    await app.chat("Pretend title").first().hover();
    await app.page.getByRole("button", { name: "Options for Pretend title" }).first().click();
    await app.page.getByRole("menuitem", { name: "Archive" }).click();
    await app.chat("Archived chats").click();
    await check("archive");

    await app.page.getByRole("button", { name: "Settings", exact: true }).click();
    await app.page.getByRole("radio", { name: "Custom" }).click();
    await check("settings");
    await app.page.getByRole("region", { name: "Usage by day" }).scrollIntoViewIfNeeded();
    await app.page.getByText("Show as a table").click();
    await check("usage");
    await app.page.getByRole("radio", { name: "Ocean" }).click();

    await app.page.getByRole("button", { name: "New chat", exact: true }).click();

    await app.page.setViewportSize({ width: 1280, height: 760 });
    await app.makeFile.click();
    await app.send("make notes");
    const artifact = app.page.frameLocator("iframe");
    await expect(artifact.getByRole("heading", { name: "Trip notes" })).toBeVisible();
    await expect(app.answers.last()).toContainText("The file is ready.");
    await check("artifact");
  });
}
