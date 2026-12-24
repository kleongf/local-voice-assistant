import type { Artifact, AppStatus, AssistantApi, Chat, Message } from "@shared/types";
import { toast } from "sonner";
import { create } from "zustand";

declare global {
  interface Window {
    assistant: AssistantApi;
  }
}

const api = window.assistant;
const NEW_CHAT_DRAFT = "new-chat-draft";
const THINKING = "thinking";

interface State {
  status: AppStatus;
  chats: Chat[];
  /** The open chat, or null for a new one that has no messages yet. */
  chatId: string | null;
  messages: Message[];
  /**
   * Changes when another chat is opened, but not when a new chat gets its ID,
   * so that sending the first message does not rebuild the text box.
   */
  pane: number;
  thinking: boolean;
  /** The files made in the open chat. */
  artifacts: Artifact[];
  openArtifactId: string | null;
}

export const useStore = create<State>(() => ({
  status: {
    setup: { state: "checking" },
    chat: { state: "starting" },
    speech: { state: "starting" },
  },
  chats: [],
  chatId: null,
  messages: [],
  pane: 0,
  thinking: localStorage.getItem(THINKING) === "true",
  artifacts: [],
  openArtifactId: null,
}));

const { getState: get, setState: set } = useStore;

export function showError(error: unknown): void {
  // Electron puts its own words in front of errors from the main process.
  const text = (error as Error).message.replace(
    /^Error invoking remote method '\w+': \w*Error: /,
    "",
  );
  toast.error(text);
}

export async function connect(): Promise<void> {
  api.onStatus((status) => set({ status }));
  api.onChatsChanged((chats) => set({ chats }));
  api.onMessage((message) => {
    if (message.chatId !== get().chatId) return;
    set(({ messages }) => ({
      messages: messages.map((old) => (old.id === message.id ? message : old)),
    }));
  });
  api.onArtifactsChanged(() => void loadArtifacts(true));
  const [status, chats] = await Promise.all([api.getStatus(), api.listChats()]);
  set({ status, chats });
}

/** With `openNew`, shows a file that was just made, if there is room beside the chat. */
async function loadArtifacts(openNew: boolean): Promise<void> {
  const { chatId, artifacts: before } = get();
  if (!chatId) return;
  const artifacts = await api.listArtifacts(chatId);
  if (get().chatId !== chatId) return;
  const made = artifacts.find(({ id }) => !before.some((old) => old.id === id));
  set({
    artifacts,
    ...(openNew && made && window.innerWidth > 900 && { openArtifactId: made.id }),
  });
}

export function openArtifact(openArtifactId: string | null): void {
  set({ openArtifactId });
}

export function newChat(): void {
  set(({ pane }) => ({
    chatId: null,
    messages: [],
    artifacts: [],
    openArtifactId: null,
    pane: pane + 1,
  }));
}

export async function openChat(chatId: string): Promise<void> {
  if (chatId === get().chatId) return;
  const found = await api.openChat(chatId);
  if (!found) return;
  set(({ pane, chats }) => ({
    chatId,
    messages: found.messages,
    artifacts: [],
    openArtifactId: null,
    pane: pane + 1,
    chats: chats.map((chat) => (chat.id === chatId ? found.chat : chat)),
  }));
  await loadArtifacts(false);
}

/** Returns false if the message could not be sent. */
export async function sendMessage(text: string): Promise<boolean> {
  const { chatId, pane, thinking } = get();
  try {
    const sent = await api.sendMessage(chatId, text, { thinking });
    if (chatId === null) localStorage.removeItem(NEW_CHAT_DRAFT);
    // Another chat may have been opened in the meantime.
    if (get().pane === pane) set({ chatId: sent.chat.id, messages: sent.messages });
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

export async function answerAgain(): Promise<void> {
  const { chatId, pane, thinking } = get();
  if (!chatId) return;
  try {
    const sent = await api.answerAgain(chatId, { thinking });
    if (get().pane === pane) set({ messages: sent.messages });
  } catch (error) {
    showError(error);
  }
}

export async function stopAnswer(): Promise<void> {
  const { chatId } = get();
  if (chatId) await api.stopAnswer(chatId);
}

export async function deleteChat(chatId: string): Promise<void> {
  await api.deleteChat(chatId);
  if (get().chatId === chatId) newChat();
  toast("Chat deleted");
}

export function getDraft(chatId: string | null): string {
  if (chatId === null) return localStorage.getItem(NEW_CHAT_DRAFT) ?? "";
  return get().chats.find((chat) => chat.id === chatId)?.draft ?? "";
}

export function saveDraft(chatId: string | null, text: string): void {
  if (chatId === null) {
    localStorage.setItem(NEW_CHAT_DRAFT, text);
    return;
  }
  set(({ chats }) => ({
    chats: chats.map((chat) => (chat.id === chatId ? { ...chat, draft: text } : chat)),
  }));
  void api.saveDraft(chatId, text);
}

export function setThinking(thinking: boolean): void {
  localStorage.setItem(THINKING, String(thinking));
  set({ thinking });
}
