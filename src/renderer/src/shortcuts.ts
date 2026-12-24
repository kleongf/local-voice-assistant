import { newChat } from "./store";
import { cancel, interrupt, press, release, useVoice } from "./voice";

/**
 * Control+M works like the microphone button: tap it to start and stop, or
 * hold it while speaking. It cannot use Command, because macOS does not say
 * when a letter is released while Command is down.
 */
export const MICROPHONE_KEYS = "⌃M";

let microphoneKeyDown = false;

/** Keys that work wherever the cursor is. Enter belongs to the text box. */
export function listenForShortcuts(): void {
  window.addEventListener("keydown", (event) => {
    const { ctrlKey, metaKey, altKey, shiftKey, code, repeat } = event;
    if (code === "KeyM" && ctrlKey && !metaKey && !altKey && !shiftKey) {
      event.preventDefault();
      if (repeat) return;
      microphoneKeyDown = true;
      press(event.timeStamp);
    } else if (code === "KeyN" && metaKey && !ctrlKey && !altKey && !shiftKey) {
      event.preventDefault();
      newChat();
    }
  });
  window.addEventListener("keyup", ({ code, timeStamp }) => {
    if (code !== "KeyM" || !microphoneKeyDown) return;
    microphoneKeyDown = false;
    release(timeStamp);
  });
  window.addEventListener("blur", () => {
    microphoneKeyDown = false;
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
