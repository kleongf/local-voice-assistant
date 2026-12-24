import { AuiIf, ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import clsx from "clsx";
import { ArrowUp, Lightbulb, Square } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { MICROPHONE_KEYS } from "../shortcuts";
import { getDraft, saveDraft, setThinking, useStore } from "../store";
import { press, registerTextBox, useVoice } from "../voice";
import MicButton from "./MicButton";

const SAVE_DRAFT_AFTER_MS = 400;

const roundButton =
  "flex size-7 shrink-0 items-center justify-center rounded-[8px] transition-[background-color,color,scale] duration-200 enabled:active:scale-[0.94]";

/*
 * The look comes from Beautiful UI's PromptBar (https://beautifului.dev, MIT
 * License), and assistant-ui handles typing, sending, and stopping.
 */
export default function Composer({ pane }: { pane: number }) {
  const phase = useVoice((state) => state.phase);
  const input = useRef<HTMLTextAreaElement>(null);
  useDraft();
  useTranscripts(pane, input);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    // While recording, Enter finishes it. The text can be checked before a
    // second Enter sends it.
    if (phase === "recording" && !event.repeat) press(event.timeStamp);
    const answering = useStore.getState().messages.at(-1)?.status;
    if (phase !== "idle" || answering === "waiting" || answering === "streaming") {
      event.preventDefault();
    }
  };

  return (
    <div className="mx-auto w-full max-w-180 px-5 pb-3">
      <ComposerPrimitive.Root className="flex flex-col gap-1.5 rounded-[14px] border border-line bg-surface p-1.5 shadow-card transition-[border-color] duration-150 focus-within:border-line-strong">
        <ComposerPrimitive.Input
          ref={input}
          autoFocus
          rows={1}
          maxRows={10}
          onKeyDown={onKeyDown}
          aria-label="Message"
          placeholder={
            phase === "recording"
              ? "Listening…"
              : phase === "transcribing"
                ? "Writing down what you said…"
                : "Ask anything…"
          }
          className="min-h-7 w-full resize-none bg-transparent px-2 py-1.5 text-[14px] leading-5 text-ink outline-none [overflow-wrap:anywhere] placeholder:text-ink-3"
        />
        <div className="flex items-center gap-1">
          <ThinkingToggle />
          <span className="flex-1" />
          <MicButton />
          <AuiIf condition={(state) => !state.thread.isRunning}>
            <ComposerPrimitive.Send
              aria-label="Send"
              title="Send (Enter)"
              className={clsx(
                roundButton,
                "bg-ink text-surface disabled:bg-line-strong disabled:text-ink-2",
              )}
            >
              <ArrowUp size={16} strokeWidth={2.4} />
            </ComposerPrimitive.Send>
          </AuiIf>
          <AuiIf condition={(state) => state.thread.isRunning}>
            <ComposerPrimitive.Cancel
              aria-label="Stop answering"
              title="Stop answering (Esc)"
              className={clsx(roundButton, "bg-ink text-surface")}
            >
              <Square size={11} fill="currentColor" strokeWidth={0} />
            </ComposerPrimitive.Cancel>
          </AuiIf>
        </div>
      </ComposerPrimitive.Root>
      <Shortcuts recording={phase === "recording"} />
    </div>
  );
}

/** Bring back what was typed here before, and keep saving it. */
function useDraft(): void {
  const aui = useAui();
  const text = useAuiState((state) => state.composer.text);
  const loaded = useRef(false);
  const unsaved = useRef<(() => void) | null>(null);

  useEffect(() => {
    aui.composer.setText(getDraft(useStore.getState().chatId));
    // Another chat is being opened, so do not wait.
    return () => unsaved.current?.();
  }, [aui]);

  useEffect(() => {
    // The first text is the saved draft itself, or nothing.
    if (!loaded.current) {
      loaded.current = true;
      return;
    }
    // Looked up now, because the chat may be a different one by the time the
    // draft is saved.
    const { chatId } = useStore.getState();
    const save = () => {
      unsaved.current = null;
      if (getDraft(chatId) !== text) saveDraft(chatId, text);
    };
    unsaved.current = save;
    const timer = setTimeout(save, SAVE_DRAFT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [text]);
}

/** Let recordings put their text at the cursor. */
function useTranscripts(pane: number, input: React.RefObject<HTMLTextAreaElement | null>): void {
  const aui = useAui();
  useEffect(
    () =>
      registerTextBox({
        pane,
        insert: (words) => {
          const box = input.current;
          if (!box) return;
          const { value, selectionStart, selectionEnd } = box;
          const before = value.slice(0, selectionStart);
          const after = value.slice(selectionEnd);
          const start = before && !/\s$/.test(before) ? `${before} ${words}` : before + words;
          aui.composer.setText(after && !/^\s/.test(after) ? `${start} ${after}` : start + after);
          requestAnimationFrame(() => {
            box.focus();
            box.setSelectionRange(start.length, start.length);
          });
        },
      }),
    [aui, input, pane],
  );
}

function ThinkingToggle() {
  const thinking = useStore((state) => state.thinking);
  return (
    <button
      type="button"
      aria-pressed={thinking}
      title="Work through the problem before answering. This is slower, and better for hard questions."
      onClick={() => setThinking(!thinking)}
      className={clsx(
        "flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[12px] font-medium transition-colors duration-150",
        thinking ? "bg-accent-tint text-accent-ink" : "text-ink-2 hover:bg-hover hover:text-ink",
      )}
    >
      <Lightbulb size={14} />
      Think first
    </button>
  );
}

function Shortcuts({ recording }: { recording: boolean }) {
  return (
    <p className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11.5px] text-ink-3">
      {recording ? (
        <>
          <Shortcut keys="Enter">finish</Shortcut>
          <Shortcut keys="Esc">throw away</Shortcut>
        </>
      ) : (
        <>
          <Shortcut keys="Enter">send</Shortcut>
          <Shortcut keys="⇧ Enter">new line</Shortcut>
          <Shortcut keys={MICROPHONE_KEYS}>tap or hold to talk</Shortcut>
        </>
      )}
    </p>
  );
}

function Shortcut({ keys, children }: { keys: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <kbd className="rounded-[4px] bg-field px-1 py-px font-sans text-[11px] text-ink-2 shadow-hairline">
        {keys}
      </kbd>
      {children}
    </span>
  );
}
