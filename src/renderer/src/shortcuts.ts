import { type Action, keysFor } from "@shared/settings";
import { actionFor, keysOf, showKeys } from "./keys";
import { changeSettings, toggleAvatar, useSettings } from "./settings";
import {
  newChat,
  searchChats,
  setSettingsOpen,
  setSidebarOpen,
  setThinking,
  toggleMakeFile,
  useStore,
} from "./store";
import { isDark } from "./theme";
import { cancel, interrupt, press, release, useVoice } from "./voice";

/** The keys of an action, as they are shown on screen. */
export function useKeys(action: Action): string {
  return useSettings((settings) => showKeys(keysFor(settings, action)));
}

const RUN: Record<Action, (event: KeyboardEvent) => void> = {
  /** Works like the microphone button: tap to start and stop, or hold while speaking. */
  microphone: ({ code, timeStamp }) => {
    microphoneKey = code;
    press(timeStamp);
  },
  newChat: () => newChat(),
  search: searchChats,
  sidebar: () => setSidebarOpen(!useStore.getState().sidebarOpen),
  thinking: () => setThinking(!useStore.getState().thinking),
  makeFile: toggleMakeFile,
  mode: () => changeSettings({ mode: isDark(useSettings.getState()) ? "light" : "dark" }),
  avatar: toggleAvatar,
  settings: () => setSettingsOpen(!useStore.getState().settingsOpen),
};

/** The microphone key that is down, without its modifiers. */
let microphoneKey: string | null = null;

/** Keys that work wherever the cursor is. Enter belongs to the text box. */
export function listenForShortcuts(): void {
  window.addEventListener("keydown", (event) => {
    const keys = keysOf(event);
    const action = keys && actionFor(useSettings.getState(), keys);
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) RUN[action](event);
  });
  window.addEventListener("keyup", ({ code, timeStamp }) => {
    if (code !== microphoneKey) return;
    microphoneKey = null;
    release(timeStamp);
  });
  window.addEventListener("blur", () => {
    microphoneKey = null;
    interrupt();
  });
  // Before other uses of Escape, such as stopping an answer.
  window.addEventListener(
    "keydown",
    (event) => {
      const { phase } = useVoice.getState();
      if (event.key !== "Escape" || (phase !== "opening" && phase !== "recording")) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    },
    { capture: true },
  );
}
