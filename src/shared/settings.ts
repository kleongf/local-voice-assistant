/** What can be chosen on the settings page. Saved in settings.json. */

export const MODES = ["system", "light", "dark"] as const;
export type Mode = (typeof MODES)[number];

export const TEXT_SIZES = ["small", "medium", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const SEND_KEYS = ["enter", "command-enter"] as const;
export type SendKeys = (typeof SEND_KEYS)[number];

/** Every color in the app is mixed from these numbers, in styles.css. */
export interface Palette {
  /** An OKLCH hue, from 0 to 360. */
  hue: number;
  /** A second hue, for small touches beside the first. */
  hue2: number;
  /** How colorful it is, from 0 (gray) to 1. */
  tint: number;
}

export const PALETTES = {
  ocean: { name: "Ocean", hue: 255, hue2: 185, tint: 1 },
  iris: { name: "Iris", hue: 293, hue2: 345, tint: 1 },
  rose: { name: "Rose", hue: 5, hue2: 55, tint: 1 },
  sunset: { name: "Sunset", hue: 45, hue2: 10, tint: 1 },
  forest: { name: "Forest", hue: 155, hue2: 95, tint: 1 },
  lagoon: { name: "Lagoon", hue: 200, hue2: 280, tint: 1 },
  graphite: { name: "Graphite", hue: 260, hue2: 260, tint: 0 },
} satisfies Record<string, Palette & { name: string }>;

export type PaletteId = keyof typeof PALETTES | "custom";

/** Each one is built in renderer/src/avatar/characters.ts. */
export const AVATARS = { robot: "Robot", cat: "Cat" } as const;
export type AvatarId = keyof typeof AVATARS;

/**
 * Things a shortcut can do, with the keys they start with. The names of the
 * keys are those of KeyboardEvent.code, after Control, Alt, Shift, and Meta.
 */
export const ACTIONS = {
  microphone: { label: "Microphone", keys: "Control+KeyM" },
  newChat: { label: "New chat", keys: "Meta+KeyN" },
  search: { label: "Search chats", keys: "Meta+KeyK" },
  sidebar: { label: "Show or hide the sidebar", keys: "Meta+KeyB" },
  thinking: { label: "Turn “Think first” on or off", keys: "Shift+Meta+KeyT" },
  makeFile: { label: "Turn “Make a file” on or off", keys: "Shift+Meta+KeyF" },
  mode: { label: "Switch between light and dark", keys: "Shift+Meta+KeyL" },
  avatar: { label: "Show or hide the avatar", keys: "Shift+Meta+KeyA" },
  settings: { label: "Open or close settings", keys: "Meta+Comma" },
} satisfies Record<string, { label: string; keys: string }>;

export type Action = keyof typeof ACTIONS;

export interface Settings {
  mode: Mode;
  palette: PaletteId;
  /** The hue of the custom palette. */
  customHue: number;
  textSize: TextSize;
  sendKeys: SendKeys;
  /** Shows the most useful keys under the text box. */
  keyHints: boolean;
  avatarVisible: boolean;
  avatarCharacter: AvatarId;
  /** Looks for a new version when the app opens, and now and then after that. */
  checkUpdates: boolean;
  /** Only the shortcuts that were changed. */
  keys: Partial<Record<Action, string>>;
}

export const DEFAULT_SETTINGS: Settings = {
  mode: "system",
  palette: "ocean",
  customHue: 320,
  textSize: "medium",
  sendKeys: "enter",
  keyHints: true,
  avatarVisible: true,
  avatarCharacter: "robot",
  checkUpdates: true,
  keys: {},
};

const oneOf = (choices: readonly string[]) => (value: unknown) => choices.includes(value as string);
const isBoolean = (value: unknown) => typeof value === "boolean";

const isKeys = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.entries(value).every(
    ([action, keys]) =>
      Object.hasOwn(ACTIONS, action) && typeof keys === "string" && keys.length < 60,
  );

/** A setting that fails its check keeps the value it had. */
const CHECKS: { [Name in keyof Settings]: (value: unknown) => boolean } = {
  mode: oneOf(MODES),
  palette: oneOf([...Object.keys(PALETTES), "custom"]),
  customHue: (value) => typeof value === "number" && value >= 0 && value <= 360,
  textSize: oneOf(TEXT_SIZES),
  sendKeys: oneOf(SEND_KEYS),
  keyHints: isBoolean,
  avatarVisible: isBoolean,
  avatarCharacter: oneOf(Object.keys(AVATARS)),
  checkUpdates: isBoolean,
  keys: isKeys,
};

/** The settings with these changes, leaving out anything that makes no sense. */
export function withChanges(settings: Settings, changes: unknown): Settings {
  if (typeof changes !== "object" || changes === null) return settings;
  const good = Object.entries(changes).filter(
    ([name, value]) => Object.hasOwn(CHECKS, name) && CHECKS[name as keyof Settings](value),
  );
  return { ...settings, ...(Object.fromEntries(good) as Partial<Settings>) };
}

export function paletteOf({ palette, customHue }: Settings): Palette {
  if (palette !== "custom") return PALETTES[palette];
  return { hue: customHue, hue2: (customHue + 50) % 360, tint: 1 };
}

export function keysFor(settings: Settings, action: Action): string {
  return settings.keys[action] ?? ACTIONS[action].keys;
}
