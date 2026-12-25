import { useStore } from "./store";
import { useVoice } from "./voice";

const TYPING_MS = 5_000;

/**
 * Tells the main process when a restart would lose something it cannot see: a
 * recording, files of an unsent message, or a word half typed.
 */
export function holdUpdates(): void {
  let typing: ReturnType<typeof setTimeout> | undefined;
  let held = false;
  const tell = () => {
    const attached = Object.values(useStore.getState().attachments).some((files) => files.length);
    const hold = typing !== undefined || attached || useVoice.getState().phase !== "idle";
    if (hold === held) return;
    held = hold;
    void window.assistant.holdUpdate(hold);
  };
  useVoice.subscribe(tell);
  useStore.subscribe(tell);
  document.addEventListener(
    "input",
    () => {
      clearTimeout(typing);
      typing = setTimeout(() => {
        typing = undefined;
        tell();
      }, TYPING_MS);
      tell();
    },
    true,
  );
}
