import type { Settings } from "./settings";

export type MessageStatus = "waiting" | "streaming" | "done" | "stopped" | "error";

export interface Chat {
  id: string;
  title: string;
  /** Text typed but not sent yet. */
  draft: string;
  createdAt: number;
  updatedAt: number;
  /** An answer is being written, or is waiting its turn. */
  busy: boolean;
  /** The workspace it belongs to, if any. */
  workspaceId: string | null;
  /** Kept, but out of the way. */
  archived: boolean;
  /** The mode only matters in a workspace with a project folder. */
  work: Work;
  /** The answer waits until the user allows something. */
  asking: boolean;
}

/** Plan can only look. Debug has to see the problem before it changes files. */
export type WorkMode = "plan" | "build" | "debug";

/** How a chat works on a project. */
export interface Work {
  mode: WorkMode;
  /** Only asks before commands that may be destructive, not before each change. */
  auto: boolean;
}

export const FIRST_WORK: Work = { mode: "build", auto: false };

/** A file whose text the app has read. The file itself is not kept. */
export interface FileInfo {
  id: string;
  name: string;
  /** Of the original file, in bytes. */
  size: number;
  /** About how long its text is. */
  tokens: number;
}

/** A group of chats that share instructions and files. */
export interface Workspace {
  id: string;
  name: string;
  instructions: string;
  /** Oldest first. */
  files: FileInfo[];
  /** The project that its chats work on, if any. */
  folder: string | null;
  /** Commands that run there without asking, word for word. */
  allowed: string[];
  createdAt: number;
}

/** A file the model was given with a question, whole or in part. */
export interface FileUse {
  name: string;
  part: boolean;
}

/** What a command may do, as far as the app can tell. */
export type Danger = "safe" | "destructive" | "unknown";

/** What a tool call does in the project folder, for the user to see. */
export interface ProjectStep {
  state: "running" | "asking" | "done" | "declined" | "stopped";
  /** Why the user is asked, or was. */
  reason?: string;
  /** The user can allow this command from now on. */
  canAlways?: boolean;
  /** For a file. The patch is in the format of a diff. */
  change?: { path: string; patch: string };
  command?: {
    command: string;
    danger: Danger;
    output: string;
    /** Null while it runs, or if it was stopped. */
    exitCode: number | null;
    timedOut: boolean;
  };
}

/** A page that a search has found. */
export interface WebResult {
  title: string;
  url: string;
}

/** What a tool call does on the web, for the user to see. */
export interface WebStep {
  state: "running" | "done" | "failed" | "stopped";
  /** For a search, the words that were sent. */
  query?: string;
  results?: WebResult[];
  /** For a page. */
  url?: string;
  title?: string;
  /** The model got only parts of the page. */
  part?: boolean;
  /** Why it failed. */
  problem?: string;
}

export type Decision = "no" | "once" | "always";

export interface FileChange {
  path: string;
  kind: "added" | "changed" | "deleted";
}

/** What an answer did to the project folder. */
export interface ProjectChanges {
  files: FileChange[];
  undone: boolean;
}

/** Something the model did with a tool while answering. */
export interface ToolStep {
  id: string;
  name: string;
  /** What the model asked for, as JSON. */
  arguments: string;
  /** What the model was told. */
  result: string;
  failed: boolean;
  artifactId: string | null;
  /** How much of the message's content came before it. */
  at: number;
  /** Steps with the same number were asked for together. */
  round: number;
  /** Only for the tools of a project. */
  project?: ProjectStep;
  /** Only for searching the web and reading pages. */
  web?: WebStep;
}

/** A file the model made. */
export interface Artifact {
  id: string;
  name: string;
  /** Works on this computer, while the app is open. */
  url: string;
  /** Works for anyone, once the file has been uploaded. */
  publicUrl: string | null;
}

export interface Message {
  id: string;
  chatId: string;
  role: "user" | "assistant";
  content: string;
  /** Sent along with the message. */
  files: FileInfo[];
  /** For an answer, the files that the model could read, whole or in part. */
  sources: FileUse[];
  /** The model's reasoning, shown in a section that folds away. */
  thinking: string;
  thinkingMs: number;
  steps: ToolStep[];
  /** Null if the answer changed no files. */
  changes: ProjectChanges | null;
  status: MessageStatus;
  error: string | null;
  /** The oldest messages were left out so that the rest would fit. */
  trimmed: boolean;
  /** How much of a long chat the model has read so far, from 0 to 1. */
  reading?: number;
  /** How many tokens of a tool call the model has written so far. */
  writing?: number;
  /** The model is summarizing earlier messages, to make room for this answer. */
  compacting?: boolean;
  createdAt: number;
}

export interface ChatWithMessages {
  chat: Chat;
  messages: Message[];
}

export interface SearchResult {
  chat: Chat;
  /** A short piece of the matching message, or empty for a title match. */
  snippet: string;
}

export interface NewMessage {
  text: string;
  /** From addFile. */
  fileIds: string[];
  /** Where a new chat goes. An existing chat stays where it is. */
  workspaceId: string | null;
  /** How a new chat works on a project. */
  work?: Work;
}

export type ContextKind =
  "instructions" | "workspace" | "summary" | "quotes" | "files" | "messages";

/** What the model would read if the chat went on now. All sizes are estimates. */
export interface ContextUse {
  used: number;
  /** The most the app gives the model. */
  limit: number;
  /** From here on, older messages are summarized after an answer. */
  compactFrom: number;
  parts: { kind: ContextKind; tokens: number }[];
  /** What the model gets in place of the messages before `summarizedBefore`. */
  summary: string | null;
  /** Older messages of the user that it still reads word for word. Null marks a gap. */
  quotes: (string | null)[];
  /** The first message that is still read word for word. */
  summarizedBefore: string | null;
  /** There is enough to summarize right now. */
  canCompact: boolean;
  compacting: boolean;
}

/** What was done on one day. Deleting a chat does not change it. */
export interface DayUsage {
  /** In local time, such as "2026-12-24". */
  day: string;
  /** Sent by the user. */
  messages: number;
  /** Tokens the model read, without those it still remembered. */
  read: number;
  /** Tokens the model wrote. */
  written: number;
  speechSeconds: number;
}

export interface AnswerOptions {
  thinking: boolean;
  /** The model may make new files. It can always change those it has made. */
  makeFile: boolean;
  /** The model may search the web and read pages. */
  web: boolean;
}

export type ModelState =
  { state: "starting" } | { state: "ready" } | { state: "error"; message: string };

export type SetupState =
  | { state: "checking" }
  | { state: "installing" }
  | { state: "downloading"; done: number; total: number }
  | { state: "done" }
  | { state: "error"; message: string };

export interface AppStatus {
  setup: SetupState;
  chat: ModelState;
  speech: ModelState;
}

/** A newer version of the app. */
export interface Update {
  version: string;
  /** What changed, one line each. */
  notes: string[];
  /** Of the download, in bytes. */
  size: number;
}

export type UpdateState =
  /** This copy of the app cannot be updated, for this reason. */
  | { state: "off"; reason: string }
  | { state: "none"; checkedAt: number | null }
  | { state: "checking" }
  | { state: "available"; update: Update }
  | { state: "downloading"; update: Update; done: number }
  /** Downloaded. The app restarts once nothing is going on. */
  | { state: "waiting"; update: Update }
  | { state: "installing"; update: Update }
  | { state: "failed"; message: string; update: Update | null };

export interface AppUpdate {
  /** The version that is running. */
  version: string;
  now: UpdateState;
}

/** Everything the window can ask the main process to do. */
export interface AssistantApi {
  getSettings(): Promise<Settings>;
  changeSettings(changes: Partial<Settings>): Promise<void>;
  /** Settings was chosen in the menu bar. */
  onOpenSettings(listener: () => void): () => void;

  getStatus(): Promise<AppStatus>;
  onStatus(listener: (status: AppStatus) => void): () => void;
  retrySetup(): Promise<void>;

  listChats(): Promise<Chat[]>;
  onChatsChanged(listener: (chats: Chat[]) => void): () => void;
  searchChats(text: string): Promise<SearchResult[]>;
  openChat(chatId: string): Promise<ChatWithMessages | null>;
  renameChat(chatId: string, title: string): Promise<void>;
  deleteChat(chatId: string): Promise<void>;
  archiveChat(chatId: string, archived: boolean): Promise<void>;
  /** With no workspace, puts the chat back in the main list. */
  moveChat(chatId: string, workspaceId: string | null): Promise<void>;
  saveDraft(chatId: string, text: string): Promise<void>;

  listWorkspaces(): Promise<Workspace[]>;
  onWorkspacesChanged(listener: (workspaces: Workspace[]) => void): () => void;
  createWorkspace(name: string): Promise<Workspace>;
  updateWorkspace(id: string, changes: { name?: string; instructions?: string }): Promise<void>;
  /** Its chats go back to the main list. */
  deleteWorkspace(id: string): Promise<void>;
  /** Lets the user pick the project folder of a workspace. */
  chooseFolder(workspaceId: string): Promise<void>;
  /** The folder itself stays as it is. */
  removeFolder(workspaceId: string): Promise<void>;

  /** Reads a file for a workspace, or for a message that will be sent. */
  addFile(workspaceId: string | null, name: string, bytes: Uint8Array): Promise<FileInfo>;
  removeFile(fileId: string): Promise<void>;

  /** With no chat ID, starts a new chat. */
  sendMessage(
    chatId: string | null,
    message: NewMessage,
    options: AnswerOptions,
  ): Promise<ChatWithMessages>;
  /** Replaces the last answer with a new one. */
  answerAgain(chatId: string, options: AnswerOptions): Promise<ChatWithMessages>;
  stopAnswer(chatId: string): Promise<void>;
  setWork(chatId: string, work: Work): Promise<void>;
  /** Answer a step that is asking. */
  decideStep(chatId: string, stepId: string, decision: Decision): Promise<void>;
  /** Ask about this command again from now on. */
  forgetCommand(workspaceId: string, command: string): Promise<void>;
  /** Put the files back that an answer changed. */
  undoChanges(messageId: string): Promise<void>;
  onMessage(listener: (message: Message) => void): () => void;

  /** With no chat, for a new one in this workspace. */
  getContext(chatId: string | null, workspaceId: string | null): Promise<ContextUse>;
  /** Summarize the older messages now, without waiting for the chat to fill up. */
  compactChat(chatId: string): Promise<void>;
  /** Summarizing has started or ended in this chat. */
  onContextChanged(listener: (chatId: string) => void): () => void;
  /** Only days with any use, oldest first. */
  getUsage(): Promise<DayUsage[]>;

  listArtifacts(chatId: string): Promise<Artifact[]>;
  /** An artifact was made, changed, or uploaded. */
  onArtifactsChanged(listener: () => void): () => void;
  showArtifactInFolder(artifactId: string): Promise<void>;
  /** Where the commands of a chat without a project run. */
  showChatFolder(chatId: string): Promise<void>;

  askForMicrophone(): Promise<boolean>;
  openMicrophoneSettings(): Promise<void>;
  /** 16 kHz mono samples in, text out. */
  transcribe(samples: Float32Array): Promise<string>;

  getUpdate(): Promise<AppUpdate>;
  onUpdate(listener: (update: AppUpdate) => void): () => void;
  checkForUpdate(): Promise<void>;
  /** Downloads the update, and restarts the app once nothing is going on. */
  installUpdate(): Promise<void>;
  cancelUpdate(): Promise<void>;
  /** Something is going on in the window that a restart would lose. */
  holdUpdate(hold: boolean): Promise<void>;
}

export const SAMPLE_RATE = 16_000;
export const MAX_RECORDING_SECONDS = 120;
