import { type Palette, paletteOf, type Settings } from "@shared/settings";
import { useSettings } from "./settings";

const systemDark = matchMedia("(prefers-color-scheme: dark)");

export const isDark = ({ mode }: Settings): boolean =>
  mode === "system" ? systemDark.matches : mode === "dark";

/** Sets the numbers that styles.css mixes every color from. */
export function applyPalette({ hue, hue2, tint }: Palette): void {
  const { style } = document.documentElement;
  style.setProperty("--hue", String(hue));
  style.setProperty("--hue-2", String(hue2));
  style.setProperty("--tint", String(tint));
}

/** Keep the window's look the same as the settings and the system's light or dark mode. */
export function followSettings(): void {
  const apply = () => {
    const settings = useSettings.getState();
    const root = document.documentElement;
    root.classList.toggle("dark", isDark(settings));
    root.dataset.textSize = settings.textSize;
    applyPalette(paletteOf(settings));
  };
  systemDark.addEventListener("change", apply);
  useSettings.subscribe(apply);
  apply();
}
