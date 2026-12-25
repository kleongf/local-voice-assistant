import { type Action, ACTIONS, keysFor, type Settings } from "@shared/settings";

const MODIFIERS = [
  ["Control", "ctrlKey", "⌃"],
  ["Alt", "altKey", "⌥"],
  ["Shift", "shiftKey", "⇧"],
  ["Meta", "metaKey", "⌘"],
] as const;

type KeyPress = Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/**
 * The keys that are down, written like "Shift+Meta+KeyT". Null while only
 * modifier keys are. Uses the place of a key and not its letter, because
 * Option changes the letters.
 */
export function keysOf(event: KeyPress): string | null {
  if (!event.code || MODIFIERS.some(([name]) => name === event.key)) return null;
  const held = MODIFIERS.filter(([, flag]) => event[flag]).map(([name]) => name);
  return [...held, event.code].join("+");
}

const SIGNS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Backspace: "⌫",
  Delete: "⌦",
};

function split(keys: string): { held: string[]; code: string } {
  const held = keys.split("+");
  return { code: held.pop()!, held };
}

/** The way a Mac writes them, such as "⇧⌘T". */
export function showKeys(keys: string): string {
  const { held, code } = split(keys);
  const signs = MODIFIERS.filter(([name]) => held.includes(name)).map(([, , sign]) => sign);
  return [...signs, SIGNS[code] ?? code.replace(/^(Key|Digit)/, "")].join("");
}

/** For aria-keyshortcuts. */
export function describeKeys(keys: string): string {
  const { held, code } = split(keys);
  return [...held, SIGNS[code] ?? code.replace(/^(Key|Digit)/, "")].join("+");
}

/** Shortcuts of macOS and of the menu bar, which should keep working. */
const TAKEN = new Set([
  ..."ACHMQVWXZ".split("").map((letter) => `Meta+Key${letter}`),
  "Shift+Meta+KeyZ",
  "Shift+Meta+KeyV",
  "Alt+Meta+KeyH",
  "Control+Meta+KeyF",
  "Control+Meta+KeyQ",
  "Meta+Digit0",
  "Meta+Minus",
  "Meta+Equal",
  "Shift+Meta+Equal",
  "Meta+Space",
  "Meta+Backquote",
  "Shift+Meta+Digit3",
  "Shift+Meta+Digit4",
  "Shift+Meta+Digit5",
]);

/** Why an action cannot have these keys, or null if it can. */
export function problemWith(settings: Settings, action: Action, keys: string): string | null {
  const { held, code } = split(keys);
  const shown = showKeys(keys);
  if (["Enter", "NumpadEnter", "Escape", "Tab"].includes(code)) {
    return `${code} already has a job in the app.`;
  }
  if (!held.some((name) => name !== "Shift") && !/^F\d+$/.test(code)) {
    return `${shown} is needed for typing. Add ⌃, ⌥, or ⌘.`;
  }
  if (TAKEN.has(keys)) return `macOS uses ${shown}.`;
  if (action === "microphone" && held.includes("Meta")) {
    return "The microphone can’t use ⌘, because macOS doesn’t say when you let go of the other key.";
  }
  const other = actionFor(settings, keys);
  if (other && other !== action) return `${shown} is already used for “${ACTIONS[other].label}”.`;
  return null;
}

export function actionFor(settings: Settings, keys: string): Action | undefined {
  return (Object.keys(ACTIONS) as Action[]).find((action) => keysFor(settings, action) === keys);
}
