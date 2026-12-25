import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";

/**
 * Does drawing the avatar slow the model down? They share the graphics chip.
 * Asks for the same text with and without the avatar, in turns, and prints
 * how fast it was written.
 */

const ROUNDS = 3;
const QUESTION =
  "Write the numbers from 1 to 200, separated by a comma and a space. Write nothing else, and make no file.";

test("the avatar does not slow the model down", async () => {
  const folder = await mkdtemp(join(tmpdir(), "assistant-avatar-"));
  const app = new App(folder);
  try {
    // As many pixels as on the Mac's own screen.
    await app.launch({ args: [resolve("."), "--force-device-scale-factor=2"] });
    await expect(app.microphone).toBeEnabled();
    await expect(app.page.getByText("Loading the models.")).toBeHidden();
    await app.page.evaluate(() => {
      const seen = window as unknown as { words: [number, number][]; frames: number };
      seen.words = [];
      seen.frames = 0;
      window.assistant.onMessage(({ content }) => {
        if (content) seen.words.push([performance.now(), content.length]);
      });
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const { clear } = WebGL2RenderingContext.prototype;
      WebGL2RenderingContext.prototype.clear = function (mask) {
        seen.frames++;
        clear.call(this, mask);
      };
    });

    const speeds: Record<"with" | "without", number[]> = { with: [], without: [] };
    for (let round = 0; round < ROUNDS * 2; round++) {
      const kind = round % 2 ? "with" : "without";
      const other = kind === "with" ? "Show avatar" : "Hide avatar";
      const button = app.page.getByRole("button", { name: other });
      if (await button.isVisible()) await button.click();
      await app.page.getByRole("button", { name: "New chat", exact: true }).click();
      await app.page.evaluate(() => {
        Object.assign(window, { words: [], frames: 0 });
        // It only moves in a window that is in use, and this one is hidden.
        window.dispatchEvent(new Event("focus"));
      });
      await app.send(QUESTION);
      await expect(app.answers.last()).toContainText("199, 200");
      await expect(app.page.getByRole("button", { name: "Send" })).toBeVisible();
      const { words, frames } = await app.page.evaluate(() => {
        const { words, frames } = window as unknown as {
          words: [number, number][];
          frames: number;
        };
        return { words, frames };
      });
      const [first, last] = [words[0]!, words.at(-1)!];
      const seconds = (last[0] - first[0]) / 1000;
      const speed = (last[1] - first[1]) / seconds;
      speeds[kind].push(speed);
      const memory = await app.electron.evaluate(({ app }) =>
        app.getAppMetrics().reduce((sum, { memory }) => sum + memory.workingSetSize / 1024, 0),
      );
      console.log(
        `${kind.padEnd(7)} ${speed.toFixed(1)} characters/s over ${seconds.toFixed(1)} s, ` +
          `${(frames / seconds).toFixed(1)} frames/s, window and app ${memory.toFixed(0)} MB`,
      );
    }
    const mean = (all: number[]) => all.reduce((sum, one) => sum + one, 0) / all.length;
    const slower = 1 - mean(speeds.with) / mean(speeds.without);
    console.log(`With the avatar: ${(slower * 100).toFixed(1)}% slower`);
    expect(slower).toBeLessThan(0.05);
  } finally {
    await app.close();
    await rm(folder, { recursive: true, force: true });
  }
});
