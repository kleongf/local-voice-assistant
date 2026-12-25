import { AuiIf, ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import clsx from "clsx";
import { ArrowUp, FilePlus, Globe, Lightbulb, Paperclip, Square } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useSettings } from "../settings";
import { useKeys } from "../shortcuts";
import {
  attachFiles,
  detachFile,
  getDraft,
  saveDraft,
  setThinking,
  setWeb,
  toggleMakeFile,
  useProject,
  useStore,
} from "../store";
import { press, registerTextBox, useVoice } from "../voice";
import { DropArea, FilePicker } from "./FileInput";
import ContextMeter from "./ContextMeter";
import FileChip from "./FileChip";
import MicButton from "./MicButton";
import WorkBar from "./WorkBar";

const SAVE_DRAFT_AFTER_MS = 400;

const roundButton =
  "flex size-7 shrink-0 items-center justify-center rounded-[8px] transition-[background-color,color,scale] duration-200 enabled:active:scale-[0.94]";

/*
 * The look comes from Beautiful UI's PromptBar (https://beautifului.dev, MIT
 * License), and assistant-ui handles typing, sending, and stopping.
 */
export default function Composer({ pane }: { pane: number }) {
  const phase = useVoice((state) => state.phase);
  const { sendKeys, keyHints } = useSettings();
  const input = useRef<HTMLTextAreaElement>(null);
  useDraft();
  useTranscripts(pane, input);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    // While recording, Enter finishes it. The text can be checked before a
    // second Enter sends it.
    if (phase === "recording") {
      event.preventDefault();
      if (!event.repeat) press(event.timeStamp);
      return;
    }
    // This Enter only starts a new line.
    if (sendKeys === "command-enter" && !event.metaKey && !event.ctrlKey) return;
    const answering = useStore.getState().messages.at(-1)?.status;
    const { attachments, chatId } = useStore.getState();
    const reading = attachments[chatId ?? ""]?.some(({ file }) => !file);
    if (reading && phase === "idle") toast("Still reading your files. Try again in a moment.");
    if (phase !== "idle" || reading || answering === "waiting" || answering === "streaming") {
      event.preventDefault();
    }
  };

  return (
    <DropArea onFiles={attach} className="mx-auto w-full max-w-180 px-5 pb-3">
      <ComposerPrimitive.Root className="text-box flex flex-col gap-1.5 rounded-[14px] border border-line bg-surface p-1.5 shadow-card transition-[border-color] duration-150 focus-within:border-accent">
        <Attachments />
        <ComposerPrimitive.Input
          ref={input}
          autoFocus
          rows={1}
          maxRows={10}
          submitMode={sendKeys === "enter" ? "enter" : "ctrlEnter"}
          onKeyDown={onKeyDown}
          // Pasted files are handled here instead.
          addAttachmentOnPaste={false}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            // Text copied from an app such as Word comes with a picture of it.
            if (!files.length || event.clipboardData.types.includes("text/plain")) return;
            event.preventDefault();
            attach(files);
          }}
          aria-label="Message"
          placeholder={
            phase === "recording"
              ? "Listening…"
              : phase === "transcribing"
                ? "Writing down what you said…"
                : "Ask anything…"
          }
          className="min-h-7 w-full resize-none bg-transparent px-2 py-1.5 text-(length:--text) leading-[1.45] text-ink outline-none [overflow-wrap:anywhere] placeholder:text-ink-3"
        />
        <div className="flex items-center gap-1">
          <FilePicker
            onFiles={attach}
            aria-label="Attach files"
            title="Attach PDFs, Word documents, or text and code files"
            className={clsx(roundButton, "text-ink-2 hover:bg-hover hover:text-ink")}
          >
            <Paperclip size={15} />
          </FilePicker>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            <ThinkingToggle />
            <MakeFileToggle />
            <WebToggle />
            <WorkBar />
          </div>
          <ContextMeter />
          <MicButton />
          <AuiIf condition={(state) => !state.thread.isRunning}>
            <ComposerPrimitive.Send
              aria-label="Send"
              title={`Send (${SEND_LABELS[sendKeys]})`}
              className={clsx(
                roundButton,
                "bg-accent-fill text-on-accent disabled:bg-line-strong disabled:text-ink-2",
              )}
            >
              <ArrowUp size={16} strokeWidth={2.4} />
            </ComposerPrimitive.Send>
          </AuiIf>
          <AuiIf condition={(state) => state.thread.isRunning}>
            <ComposerPrimitive.Cancel
              aria-label="Stop answering"
              title="Stop answering (Esc)"
              className={clsx(roundButton, "bg-accent-fill text-on-accent")}
            >
              <Square size={11} fill="currentColor" strokeWidth={0} />
            </ComposerPrimitive.Cancel>
          </AuiIf>
        </div>
      </ComposerPrimitive.Root>
      {(keyHints || phase === "recording") && <Shortcuts recording={phase === "recording"} />}
    </DropArea>
  );
}

const SEND_LABELS = { enter: "Enter", "command-enter": "⌘ Enter" };

const attach = (files: File[]) => void attachFiles(files);

const NONE: never[] = [];

function Attachments() {
  const attachments = useStore((state) => state.attachments[state.chatId ?? ""] ?? NONE);
  if (!attachments.length) return null;
  return (
    <ul aria-label="Files to send" className="flex flex-wrap gap-1.5 px-1 pt-1">
      {attachments.map((attachment) => (
        <FileChip
          key={attachment.key}
          name={attachment.name}
          reading={!attachment.file}
          onRemove={() => detachFile(attachment)}
        />
      ))}
    </ul>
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
    <Toggle
      on={thinking}
      onClick={() => setThinking(!thinking)}
      name="Think first"
      title="Work through the problem before answering. This is slower, and better for hard questions."
    >
      <Lightbulb size={14} />
    </Toggle>
  );
}

function MakeFileToggle() {
  const on = useStore(({ makeFile, chatId }) => makeFile[chatId ?? ""] ?? false);
  // There, the model makes files in the project itself.
  if (useProject()) return null;
  return (
    <Toggle
      on={on}
      onClick={toggleMakeFile}
      name="Make a file"
      title="Save the next answer as a file, such as a document or a web page. Changing a file later works without this."
    >
      <FilePlus size={14} />
    </Toggle>
  );
}

function WebToggle() {
  const web = useStore((state) => state.web);
  return (
    <Toggle
      on={web}
      onClick={() => setWeb(!web)}
      name="Web"
      title="Lets the model search with DuckDuckGo and read web pages when it needs to. The words it searches for leave your Mac, and the chat shows them."
    >
      <Globe size={14} />
    </Toggle>
  );
}

interface ToggleProps {
  on: boolean;
  name: string;
  title: string;
  onClick: () => void;
  children: ReactNode;
}

function Toggle({ on, name, title, onClick, children }: ToggleProps) {
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={on}
      title={`${name}: ${title}`}
      onClick={onClick}
      className={clsx(
        "flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[12px] font-medium whitespace-nowrap transition-colors duration-150",
        on ? "bg-accent-tint text-accent-ink" : "text-ink-2 hover:bg-hover hover:text-ink",
      )}
    >
      {children}
      <span className="name">{name}</span>
    </button>
  );
}

function Shortcuts({ recording }: { recording: boolean }) {
  const sendKeys = useSettings((settings) => settings.sendKeys);
  const microphone = useKeys("microphone");
  return (
    <p className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11.5px] text-ink-3">
      {recording ? (
        <>
          <Shortcut keys="Enter">finish</Shortcut>
          <Shortcut keys="Esc">throw away</Shortcut>
        </>
      ) : (
        <>
          <Shortcut keys={SEND_LABELS[sendKeys]}>send</Shortcut>
          <Shortcut keys={sendKeys === "enter" ? "⇧ Enter" : "Enter"}>new line</Shortcut>
          <Shortcut keys={microphone}>tap or hold to talk</Shortcut>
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
