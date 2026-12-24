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
}

export interface Message {
  id: string;
  chatId: string;
  role: "user" | "assistant";
  content: string;
  /** The model's reasoning, shown in a section that folds away. */
  thinking: string;
  thinkingMs: number;
  status: MessageStatus;
  error: string | null;
  /** The oldest messages were left out so that the rest would fit. */
  trimmed: boolean;
  /** How much of a long chat the model has read so far, from 0 to 1. */
  reading?: number;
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

export interface AnswerOptions {
  thinking: boolean;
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

/** Everything the window can ask the main process to do. */
export interface AssistantApi {
  getStatus(): Promise<AppStatus>;
  onStatus(listener: (status: AppStatus) => void): () => void;
  retrySetup(): Promise<void>;

  listChats(): Promise<Chat[]>;
  onChatsChanged(listener: (chats: Chat[]) => void): () => void;
  searchChats(text: string): Promise<SearchResult[]>;
  openChat(chatId: string): Promise<ChatWithMessages | null>;
  renameChat(chatId: string, title: string): Promise<void>;
  deleteChat(chatId: string): Promise<void>;
  saveDraft(chatId: string, text: string): Promise<void>;

  /** With no chat ID, starts a new chat. */
  sendMessage(
    chatId: string | null,
    text: string,
    options: AnswerOptions,
  ): Promise<ChatWithMessages>;
  /** Replaces the last answer with a new one. */
  answerAgain(chatId: string, options: AnswerOptions): Promise<ChatWithMessages>;
  stopAnswer(chatId: string): Promise<void>;
  onMessage(listener: (message: Message) => void): () => void;

  askForMicrophone(): Promise<boolean>;
  openMicrophoneSettings(): Promise<void>;
  /** 16 kHz mono samples in, text out. */
  transcribe(samples: Float32Array): Promise<string>;
}

export const SAMPLE_RATE = 16_000;
export const MAX_RECORDING_SECONDS = 120;
