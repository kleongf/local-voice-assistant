import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { App } from "../app/app";

/**
 * Does drawing the avatar slow the model down? They share the graphics chip.
 * Asks for the same text with and without the avatar, in turns, and prints
 * how fast it was written. Qwen writes digits, commas, and spaces one token at
 * a time, so characters are a fair measure even if it leaves out the commas.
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
    // In a low window there is no room for the avatar.
    await app.page.setViewportSize({ width: 1080, height: 760 });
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
    const drawn: typeof speeds = { with: [], without: [] };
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
      await expect(app.answers.last()).toContainText(/199\D+200/);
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
      drawn[kind].push(frames / seconds);
      const memory = await app.electron.evaluate(({ app }) =>
        app.getAppMetrics().reduce((sum, { memory }) => sum + memory.workingSetSize / 1024, 0),
      );
      console.log(
        `${kind.padEnd(7)} ${speed.toFixed(1)} characters/s over ${seconds.toFixed(1)} s, ` +
          `${(frames / seconds).toFixed(1)} frames/s, window and app ${memory.toFixed(0)} MB`,
      );
    }
    expect(Math.min(...drawn.with), "the avatar moved").toBeGreaterThan(5);
    expect(Math.max(...drawn.without), "nothing else was counted").toBe(0);
    const mean = (all: number[]) => all.reduce((sum, one) => sum + one, 0) / all.length;
    const slower = 1 - mean(speeds.with) / mean(speeds.without);
    console.log(`With the avatar: ${(slower * 100).toFixed(1)}% slower`);
    expect(slower).toBeLessThan(0.05);
  } finally {
    await app.close();
    await rm(folder, { recursive: true, force: true });
  }
});
