import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEFAULT_SETTINGS, keysFor, paletteOf } from "../../src/shared/settings";
import { SettingsFile } from "../../src/main/settings";

const newPath = () => join(mkdtempSync(join(tmpdir(), "settings-")), "settings.json");
const quiet = () => {};

describe("SettingsFile", () => {
  test("starts with the defaults, and remembers changes", () => {
    const path = newPath();
    const file = new SettingsFile(path, quiet);
    expect(file.current).toEqual(DEFAULT_SETTINGS);
    file.change({ mode: "dark", keys: { newChat: "Control+KeyJ" } });
    const { current } = new SettingsFile(path, quiet);
    expect(current).toEqual({
      ...DEFAULT_SETTINGS,
      mode: "dark",
      keys: { newChat: "Control+KeyJ" },
    });
    expect(keysFor(current, "newChat")).toBe("Control+KeyJ");
    expect(keysFor(current, "microphone")).toBe("Control+KeyM");
  });

  test("ignores what makes no sense, and keeps the rest", () => {
    const path = newPath();
    writeFileSync(
      path,
      JSON.stringify({
        mode: "purple",
        customHue: 900,
        keys: { fly: "KeyF" },
        palette: "rose",
        x: 1,
      }),
    );
    expect(new SettingsFile(path, quiet).current).toEqual({ ...DEFAULT_SETTINGS, palette: "rose" });
  });

  test("a damaged file gives the defaults, and says so in the log", () => {
    const path = newPath();
    writeFileSync(path, "{ half");
    const lines: string[] = [];
    const file = new SettingsFile(path, (line) => lines.push(line));
    expect(file.current).toEqual(DEFAULT_SETTINGS);
    expect(lines).toHaveLength(1);
    file.change({ textSize: "large" });
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ textSize: "large" });
  });
});

test("the custom palette uses the chosen hue", () => {
  const palette = paletteOf({ ...DEFAULT_SETTINGS, palette: "custom", customHue: 340 });
  expect(palette).toEqual({ hue: 340, hue2: 30, tint: 1 });
});
