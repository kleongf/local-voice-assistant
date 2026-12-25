import { expect, test } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/shared/settings";
import {
  actionFor,
  describeKeys,
  keysOf,
  problemWith,
  showKeys,
} from "../../src/renderer/src/keys";

const none = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };

test("keys are read by their place, with modifiers in one order", () => {
  expect(keysOf({ ...none, code: "KeyT", key: "†", altKey: true, metaKey: true })).toBe(
    "Alt+Meta+KeyT",
  );
  expect(keysOf({ ...none, code: "ShiftLeft", key: "Shift", shiftKey: true })).toBeNull();
});

test("keys are shown the way a Mac writes them", () => {
  expect(showKeys("Shift+Meta+KeyT")).toBe("⇧⌘T");
  expect(showKeys("Meta+Comma")).toBe("⌘,");
  expect(showKeys("F5")).toBe("F5");
  expect(describeKeys("Control+KeyM")).toBe("Control+M");
});

test("keys that would get in the way are refused", () => {
  const refused = (keys: string) => problemWith(DEFAULT_SETTINGS, "newChat", keys);
  expect(refused("KeyA")).toContain("needed for typing");
  expect(refused("Shift+KeyA")).toContain("needed for typing");
  expect(refused("Meta+KeyC")).toContain("macOS uses ⌘C");
  expect(refused("Control+Enter")).toContain("already has a job");
  expect(refused("Meta+KeyK")).toContain("“Search chats”");
  expect(refused("Meta+KeyN")).toBeNull();
  expect(refused("F5")).toBeNull();
  expect(problemWith(DEFAULT_SETTINGS, "microphone", "Meta+KeyJ")).toContain("can’t use ⌘");
});

test("a changed shortcut takes over, and its old keys are free", () => {
  const settings = { ...DEFAULT_SETTINGS, keys: { newChat: "Control+KeyJ" } };
  expect(actionFor(settings, "Control+KeyJ")).toBe("newChat");
  expect(actionFor(settings, "Meta+KeyN")).toBeUndefined();
});
