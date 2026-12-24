import { describe, expect, test } from "vitest";
import { HOLD_MS, PressToTalk } from "../../src/renderer/src/press";

describe("PressToTalk", () => {
  test("two clicks start and stop", () => {
    const button = new PressToTalk();
    expect(button.press(0)).toBe("start");
    expect(button.release(HOLD_MS - 1)).toBeNull();
    expect(button.press(5000)).toBe("stop");
    expect(button.release(5050)).toBeNull();
    expect(button.press(6000)).toBe("start");
  });

  test("holding records until the release", () => {
    const button = new PressToTalk();
    expect(button.press(0)).toBe("start");
    expect(button.press(100)).toBeNull();
    expect(button.release(HOLD_MS)).toBe("stop");
    expect(button.press(1000)).toBe("start");
  });

  test("losing the release stops a hold, but not a recording started by a click", () => {
    const button = new PressToTalk();
    button.press(0);
    expect(button.interrupt()).toBe("stop");
    button.press(1000);
    button.release(1010);
    expect(button.interrupt()).toBeNull();
    expect(button.press(2000)).toBe("stop");
  });
});
