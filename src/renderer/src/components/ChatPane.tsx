import {
  ActionBarPrimitive,
  type AppendMessage,
  AssistantRuntimeProvider,
  AuiIf,
  MessageNotSentError,
  MessagePrimitive,
  type ThreadMessageLike,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import type { Message, ToolStep } from "@shared/types";
import {
  ArrowDown,
  Check,
  Code,
  Copy,
  FileText,
  Hammer,
  MessageCircleQuestion,
  RotateCcw,
  Sigma,
} from "lucide-react";
import type { ReactNode } from "react";
import { tone } from "../colors";
import {
  answerAgain,
  buildPlan,
  openWorkspace,
  sendMessage,
  stopAnswer,
  useProject,
  useStore,
} from "../store";
import { useVoice } from "../voice";
import Avatar from "./Avatar";
import ArtifactCard from "./ArtifactCard";
import ChangesBar from "./ChangesBar";
import Composer from "./Composer";
import FileChip from "./FileChip";
import Markdown from "./Markdown";
import ProjectCard from "./ProjectCard";
import SummaryMark from "./SummaryMark";
import Thinking from "./Thinking";
import WebCard from "./WebCard";

const SUGGESTIONS = [
  {
    prompt: "Write a Python function that checks whether a string is a palindrome.",
    Icon: Code,
    hue: 160,
  },
  { prompt: "Solve x² − 5x + 6 = 0 and show the steps.", Icon: Sigma, hue: 293 },
  { prompt: "What is the difference between TCP and UDP?", Icon: MessageCircleQuestion, hue: 50 },
];

const isAnswering = ({ status }: Message) => status === "waiting" || status === "streaming";

/** One conversation. assistant-ui runs the thread, and our store feeds it. */
export default function ChatPane({ pane }: { pane: number }) {
  const messages = useStore((state) => state.messages);
  const readingFiles = useStore(({ attachments, chatId }) =>
    (attachments[chatId ?? ""] ?? []).some(({ file }) => !file),
  );
  const voiceIdle = useVoice((state) => state.phase === "idle");
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage,
    isRunning: messages.some(isAnswering),
    // A recording still has text to add.
    isSendDisabled: !voiceIdle || readingFiles,
    onNew: async (message: AppendMessage) => {
      const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
      // Puts the text back in the box.
      if (!(await sendMessage(text))) throw new MessageNotSentError();
    },
    onReload: answerAgain,
    onCancel: stopAnswer,
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Header />
      <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col">
        <AuiIf condition={(state) => state.thread.messages.length === 0}>
          <Welcome />
        </AuiIf>
        <AuiIf condition={(state) => state.thread.messages.length > 0}>
          <div className="relative min-h-0 flex-1">
            <ThreadPrimitive.Viewport className="h-full overflow-y-auto [scrollbar-gutter:stable_both-edges]">
              <div className="mx-auto flex w-full max-w-180 flex-col gap-6 px-5 pt-2 pb-8">
                <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
              </div>
              <ThreadPrimitive.ScrollToBottom
                aria-label="Scroll to the newest message"
                className="absolute bottom-3 left-1/2 flex size-8 -translate-x-1/2 items-center justify-center rounded-full bg-surface text-ink-2 shadow-raised transition-opacity duration-150 hover:text-ink disabled:pointer-events-none disabled:opacity-0"
              >
                <ArrowDown size={15} />
              </ThreadPrimitive.ScrollToBottom>
            </ThreadPrimitive.Viewport>
          </div>
        </AuiIf>
        <ModelNotice />
        <Composer pane={pane} />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function convertMessage(message: Message): ThreadMessageLike {
  return {
    id: message.id,
    role: message.role,
    content: message.steps.length
      ? splitAtSteps(message)
      : [{ type: "text", text: message.content }],
    createdAt: new Date(message.createdAt),
    ...(message.role === "assistant" && { status: convertStatus(message) }),
  };
}

interface ShownStep {
  step: ToolStep;
  running: boolean;
}

/** The text with each tool call at the place where the model made it. */
function splitAtSteps(message: Message) {
  const { content, steps } = message;
  const parts: Exclude<ThreadMessageLike["content"], string>[number][] = [];
  let from = 0;
  const addText = (to: number) => {
    const text = content.slice(from, to).trim();
    if (text) parts.push({ type: "text", text });
    from = to;
  };
  for (const step of steps) {
    addText(step.at);
    parts.push({
      type: "tool-call",
      toolCallId: step.id,
      toolName: step.name,
      argsText: step.arguments,
      result: step.result,
      artifact: { step, running: isAnswering(message) } satisfies ShownStep,
    });
  }
  addText(content.length);
  return parts;
}

function StepCard({ artifact }: { artifact?: unknown }) {
  const { step, running } = artifact as ShownStep;
  if (step.web) return <WebCard web={step.web} running={running} />;
  if (step.project) return <ProjectCard step={step} running={running} />;
  return <ArtifactCard step={step} />;
}

function convertStatus(message: Message): NonNullable<ThreadMessageLike["status"]> {
  if (isAnswering(message)) return { type: "running" };
  if (message.status === "stopped") return { type: "incomplete", reason: "cancelled" };
  if (message.status === "error") return { type: "incomplete", reason: "error" };
  return { type: "complete", reason: "stop" };
}

function Header() {
  const title = useStore(({ chats, chatId }) => chats.find((chat) => chat.id === chatId)?.title);
  const workspace = useStore(({ workspaces, workspaceId }) =>
    workspaces.find(({ id }) => id === workspaceId),
  );
  return (
    <header className="drag flex h-13 shrink-0 items-center justify-center px-16">
      {workspace && (
        <>
          <button
            type="button"
            title={`Open the workspace “${workspace.name}”`}
            onClick={() => openWorkspace(workspace.id)}
            className="max-w-50 shrink-0 truncate rounded-[6px] px-1.5 py-0.5 text-[13px] text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink"
          >
            {workspace.name}
          </button>
          <span aria-hidden className="mr-1.5 text-[13px] text-ink-3">
            /
          </span>
        </>
      )}
      <h1 className="truncate text-[13px] font-medium text-ink-2">{title ?? "New chat"}</h1>
    </header>
  );
}

function Welcome() {
  return (
    <div className="welcome flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-5">
      <Avatar className="h-56 w-64 [@media(max-height:620px)]:hidden" />
      <h2 className="text-[22px] font-semibold tracking-[-0.02em]">What can I help with?</h2>
      <div className="flex w-full max-w-110 flex-col gap-2">
        {SUGGESTIONS.map(({ prompt, Icon, hue }) => (
          <ThreadPrimitive.Suggestion
            key={prompt}
            prompt={prompt}
            send={false}
            className="flex items-center gap-3 rounded-card bg-surface px-3 py-2.5 text-left text-[13px] text-ink-2 shadow-btn transition-colors duration-150 hover:bg-hover hover:text-ink"
          >
            <span
              style={tone(hue)}
              className="tone-tile flex size-7 shrink-0 items-center justify-center rounded-[8px]"
            >
              <Icon size={15} />
            </span>
            {prompt}
          </ThreadPrimitive.Suggestion>
        ))}
      </div>
    </div>
  );
}

/** Says so when a model is not ready, and why. */
function ModelNotice() {
  const { chat, speech } = useStore((state) => state.status);
  const problems = [chat, speech].flatMap((model) =>
    model.state === "error" ? [model.message] : [],
  );
  if (problems.length === 0 && chat.state !== "starting") return null;
  return (
    <div className="mx-auto w-full max-w-180 px-5 pb-2 text-[12.5px]">
      {problems.length > 0 ? (
        <p role="alert" className="text-red-ink">
          {problems.join(" ")} Quit the app and open it again.
        </p>
      ) : (
        <p role="status" className="text-center text-ink-3">
          Loading the models. You can already type.
        </p>
      )}
    </div>
  );
}

function UserMessage() {
  const id = useAuiState((state) => state.message.id);
  const files = useStore((state) => state.messages.find((message) => message.id === id)?.files);
  return (
    <>
      <SummaryMark messageId={id} />
      <MessagePrimitive.Root className="flex flex-col items-end gap-1.5">
        {files && files.length > 0 && (
          <ul
            aria-label="Attached files"
            className="flex max-w-[85%] flex-wrap justify-end gap-1.5"
          >
            {files.map((file) => (
              <FileChip key={file.id} name={file.name} />
            ))}
          </ul>
        )}
        <div className="max-w-[85%] rounded-xl bg-accent-tint px-3.5 py-2 text-(length:--text) leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere]">
          <MessagePrimitive.Parts />
        </div>
      </MessagePrimitive.Root>
    </>
  );
}

function AssistantMessage() {
  const id = useAuiState((state) => state.message.id);
  const message = useStore((state) => state.messages.find((message) => message.id === id));
  // assistant-ui can show a message for a moment after it has been replaced.
  if (!message) return null;
  return (
    <MessagePrimitive.Root className="group/message" aria-busy={isAnswering(message)}>
      {message.trimmed && (
        <Notice>This chat is long, so the model did not see its oldest messages.</Notice>
      )}
      {message.sources.length > 0 && <Sources message={message} />}
      {message.thinking && <Thinking message={message} />}
      {(message.content || message.steps.length > 0) && (
        <MessagePrimitive.Parts components={{ Text: Markdown, tools: { Override: StepCard } }} />
      )}
      {(message.writing !== undefined ||
        (!message.content && !message.thinking) ||
        message.steps.at(-1)?.at === message.content.length) && <Progress message={message} />}
      {message.changes && !isAnswering(message) && <ChangesBar message={message} />}
      <BuildThis message={message} />
      {message.status === "stopped" && <Notice>You stopped this answer.</Notice>}
      {message.error && (
        <p role="alert" className="mt-2 text-[13px] text-red-ink">
          {message.error}
        </p>
      )}
      <ActionBarPrimitive.Root
        hideWhenRunning
        className="mt-2 -ml-1.5 flex gap-0.5 text-ink-3 opacity-0 transition-opacity duration-150 group-last/message:opacity-100 group-hover/message:opacity-100 focus-within:opacity-100"
      >
        {message.content && (
          <ActionBarPrimitive.Copy aria-label="Copy answer" title="Copy" className={actionButton}>
            <AuiIf condition={(state) => !state.message.isCopied}>
              <Copy size={14} />
            </AuiIf>
            <AuiIf condition={(state) => state.message.isCopied}>
              <Check size={14} />
            </AuiIf>
          </ActionBarPrimitive.Copy>
        )}
        <AuiIf condition={(state) => state.message.isLast}>
          <ActionBarPrimitive.Reload
            aria-label="Answer again"
            title="Answer again"
            className={actionButton}
          >
            <RotateCcw size={14} />
          </ActionBarPrimitive.Reload>
        </AuiIf>
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}

/** Turns a finished plan into work. */
function BuildThis({ message }: { message: Message }) {
  const folder = useProject();
  const planned = useStore(({ chats, chatId, messages }) => {
    const chat = chats.find(({ id }) => id === chatId);
    return chat?.work.mode === "plan" && messages.at(-1)?.id === message.id;
  });
  if (!folder || !planned || message.status !== "done") return null;
  return (
    <button
      type="button"
      title="Switches to Build and starts with this plan"
      onClick={() => void buildPlan()}
      className="mt-3 flex h-8 items-center gap-1.5 rounded-control px-3 text-[13px] font-medium shadow-btn hover:bg-hover"
    >
      <Hammer size={14} /> Build this
    </button>
  );
}

const actionButton =
  "flex size-7 items-center justify-center rounded-[8px] transition-colors duration-150 hover:bg-hover hover:text-ink";

function Notice({ children }: { children: ReactNode }) {
  return <p className="my-2 text-[12.5px] text-ink-3">{children}</p>;
}

/** Which files the model was given, and whether it saw all of them. */
function Sources({ message }: { message: Message }) {
  return (
    <p className="mb-2 flex items-start gap-1.5 text-[12.5px] text-ink-3">
      <FileText size={13} className="mt-0.75 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {"Read "}
        {message.sources.map(({ name, part }) => (part ? `parts of ${name}` : name)).join(", ")}
      </span>
    </p>
  );
}

/** What is happening before the first word arrives. */
function Progress({ message }: { message: Message }) {
  const loading = useStore((state) => state.status.chat.state === "starting");
  const alone = useStore((state) => state.chats.filter((chat) => chat.busy).length < 2);
  const project = useProject();
  const step = message.steps.at(-1);
  if (!isAnswering(message)) return null;
  // The step's own card says what is going on.
  if (step?.project && ["running", "asking"].includes(step.project.state)) return null;
  if (step?.web?.state === "running") return null;
  let text = step ? "Thinking about the next step" : "Thinking of an answer";
  if (message.compacting) {
    text = "Summarizing earlier messages to make room";
  } else if (message.writing !== undefined) {
    // A token is about three quarters of a word.
    const words = Math.round(message.writing * 0.75);
    text = project
      ? `Preparing the next step: about ${words} words so far`
      : `Writing a file: about ${words} words so far`;
  } else if (message.reading !== undefined) {
    text = `Reading: ${Math.round(message.reading * 100)}%`;
  } else if (message.status === "waiting") {
    if (loading) text = "Waiting for the model to load";
    else if (!alone) text = "Waiting for the answer in another chat";
  }
  return (
    <p role="status" className="animate-pulse text-[13px] text-ink-3">
      {text}
    </p>
  );
}
