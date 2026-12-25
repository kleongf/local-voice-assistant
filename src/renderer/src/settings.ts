import { DEFAULT_SETTINGS, type Settings, withChanges } from "@shared/settings";
import { create } from "zustand";
import { showError } from "./store";

export const useSettings = create<Settings>(() => DEFAULT_SETTINGS);

/** Has to finish before the first drawing, or the window would flash in other colors. */
export async function loadSettings(): Promise<void> {
  useSettings.setState(await window.assistant.getSettings());
}

/** Takes effect at once, and is saved. */
export function changeSettings(changes: Partial<Settings>): void {
  useSettings.setState((settings) => withChanges(settings, changes));
  window.assistant.changeSettings(changes).catch(showError);
}

export function toggleAvatar(): void {
  changeSettings({ avatarVisible: !useSettings.getState().avatarVisible });
}
