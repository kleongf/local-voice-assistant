import { MAX_FILE_BYTES, MAX_FILES_PER_MESSAGE } from "@shared/files";
import type {
  AnswerOptions,
  Artifact,
  AppStatus,
  AssistantApi,
  Chat,
  ContextUse,
  Decision,
  FileInfo,
  Message,
  Work,
  Workspace,
} from "@shared/types";
import { FIRST_WORK } from "@shared/types";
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
const WEB = "web";

/** A file added to a message that has not been sent yet. */
export interface Attachment {
  /** Made here, because the file has no ID until it has been read. */
  key: string;
  name: string;
  file: FileInfo | null;
}

export type Page = "chat" | "workspace" | "archive";

interface State {
  status: AppStatus;
  chats: Chat[];
  workspaces: Workspace[];
  page: Page;
  /** The open workspace, or the one that a new chat will belong to. */
  workspaceId: string | null;
  /** By chat ID, or under "" for a new chat. */
  attachments: Record<string, Attachment[]>;
  /** The open chat, or null for a new one that has no messages yet. */
  chatId: string | null;
  messages: Message[];
  /**
   * Changes when another chat is opened, but not when a new chat gets its ID,
   * so that sending the first message does not rebuild the text box.
   */
  pane: number;
  sidebarOpen: boolean;
  /** Settings cover the page that is open, which comes back afterwards. */
  settingsOpen: boolean;
  thinking: boolean;
  /** The model may use the web. */
  web: boolean;
  /**
   * The next answer may make a file. By chat ID, or under "" for a new chat.
   * Sending turns it off again, so that it is not forgotten.
   */
  makeFile: Record<string, boolean>;
  /** What fills the model's context in the open chat. */
  context: ContextUse | null;
  /** For a new chat that has no messages yet. */
  newWork: Work;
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
  workspaces: [],
  page: "chat",
  workspaceId: null,
  attachments: {},
  chatId: null,
  messages: [],
  pane: 0,
  sidebarOpen: window.innerWidth >= 720,
  settingsOpen: false,
  thinking: localStorage.getItem(THINKING) === "true",
  web: localStorage.getItem(WEB) !== "false",
  makeFile: {},
  context: null,
  newWork: FIRST_WORK,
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
  api.onWorkspacesChanged((workspaces) => set({ workspaces }));
  api.onMessage((message) => {
    if (message.chatId !== get().chatId) return;
    set(({ messages }) => ({
      messages: messages.map((old) => (old.id === message.id ? message : old)),
    }));
  });
  api.onContextChanged((chatId) => {
    if (chatId === get().chatId) void loadContext();
  });
  api.onArtifactsChanged(() => void loadArtifacts(true));
  api.onOpenSettings(() => setSettingsOpen(true));
  const [status, chats, workspaces] = await Promise.all([
    api.getStatus(),
    api.listChats(),
    api.listWorkspaces(),
  ]);
  set({ status, chats, workspaces });
}

export async function loadContext(): Promise<void> {
  const { chatId, workspaceId } = get();
  const context = await api.getContext(chatId, workspaceId);
  if (get().chatId === chatId && get().workspaceId === workspaceId) set({ context });
}

export async function compactChat(): Promise<void> {
  const { chatId } = get();
  if (!chatId) return;
  try {
    await api.compactChat(chatId);
  } catch (error) {
    showError(error);
  }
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

export function setSidebarOpen(sidebarOpen: boolean): void {
  set({ sidebarOpen });
}

export function setSettingsOpen(settingsOpen: boolean): void {
  set({ settingsOpen });
}

/** Put the cursor in the search box. */
export function searchChats(): void {
  setSidebarOpen(true);
  requestAnimationFrame(() =>
    document.querySelector<HTMLInputElement>("[role=searchbox]")?.focus(),
  );
}

export function openArtifact(openArtifactId: string | null): void {
  set({ openArtifactId });
}

export function newChat(workspaceId: string | null = null): void {
  set(({ pane }) => ({
    settingsOpen: false,
    page: "chat",
    workspaceId,
    chatId: null,
    newWork: FIRST_WORK,
    messages: [],
    artifacts: [],
    openArtifactId: null,
    pane: pane + 1,
  }));
}

/** Show a page other than a chat. */
function openPage(page: Page, workspaceId: string | null): void {
  set(({ pane }) => ({
    settingsOpen: false,
    page,
    workspaceId,
    chatId: null,
    messages: [],
    artifacts: [],
    openArtifactId: null,
    pane: pane + 1,
  }));
}

export function openWorkspace(workspaceId: string): void {
  openPage("workspace", workspaceId);
}

export function openArchive(): void {
  openPage("archive", null);
}

export async function openChat(chatId: string): Promise<void> {
  if (chatId === get().chatId) {
    setSettingsOpen(false);
    return;
  }
  const found = await api.openChat(chatId);
  if (!found) return;
  set(({ pane, chats }) => ({
    settingsOpen: false,
    page: "chat",
    workspaceId: found.chat.workspaceId,
    chatId,
    messages: found.messages,
    artifacts: [],
    openArtifactId: null,
    pane: pane + 1,
    chats: chats.map((chat) => (chat.id === chatId ? found.chat : chat)),
  }));
  await loadArtifacts(false);
}

function answerOptions(chatId: string | null): AnswerOptions {
  const { thinking, makeFile, web } = get();
  return { thinking, makeFile: makeFile[chatId ?? ""] ?? false, web };
}

/** Returns false if the message could not be sent. */
export async function sendMessage(text: string): Promise<boolean> {
  const { chatId, pane, workspaceId, newWork } = get();
  const attached = get().attachments[chatId ?? ""] ?? [];
  const fileIds = attached.flatMap(({ file }) => (file ? [file.id] : []));
  try {
    const sent = await api.sendMessage(
      chatId,
      { text, fileIds, workspaceId, work: newWork },
      answerOptions(chatId),
    );
    setMakeFile(chatId, false);
    if (chatId === null) localStorage.removeItem(NEW_CHAT_DRAFT);
    changeAttachments(chatId, (all) => all.filter((one) => !attached.includes(one)));
    // Another chat may have been opened in the meantime.
    if (get().pane === pane) set({ chatId: sent.chat.id, messages: sent.messages });
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

export async function answerAgain(): Promise<void> {
  const { chatId, pane } = get();
  if (!chatId) return;
  try {
    const sent = await api.answerAgain(chatId, answerOptions(chatId));
    setMakeFile(chatId, false);
    if (get().pane === pane) set({ messages: sent.messages });
  } catch (error) {
    showError(error);
  }
}

export async function stopAnswer(): Promise<void> {
  const { chatId } = get();
  if (chatId) await api.stopAnswer(chatId);
}

const projectOf = ({ workspaces, workspaceId }: State): string | null =>
  workspaces.find(({ id }) => id === workspaceId)?.folder ?? null;

/** The project folder that the open chat works on, if any. */
export const useProject = (): string | null => useStore(projectOf);

/** Give the open chat a project folder that the user picks. */
export async function workInFolder(): Promise<void> {
  const { chatId, workspaceId, pane } = get();
  try {
    const id = await api.workInFolder(chatId, workspaceId);
    if (id && get().pane === pane) set({ workspaceId: id });
  } catch (error) {
    showError(error);
  }
}

export async function setWork(work: Work): Promise<void> {
  const { chatId } = get();
  if (!chatId) set({ newWork: work });
  else await api.setWork(chatId, work).catch(showError);
}

/** Go from the plan in the open chat to doing it. */
export async function buildPlan(): Promise<void> {
  const chat = get().chats.find(({ id }) => id === get().chatId);
  if (!chat) return;
  await setWork({ ...chat.work, mode: "build" });
  await sendMessage("Build this plan.");
}

export async function decideStep(stepId: string, decision: Decision): Promise<void> {
  const { chatId } = get();
  if (chatId) await api.decideStep(chatId, stepId, decision).catch(showError);
}

export async function undoChanges(messageId: string): Promise<void> {
  await api.undoChanges(messageId).catch(showError);
}

export async function deleteChat(chatId: string): Promise<void> {
  await api.deleteChat(chatId);
  if (get().chatId === chatId) newChat(get().workspaceId);
  toast("Chat deleted");
}

export async function archiveChat(chatId: string): Promise<void> {
  await api.archiveChat(chatId, true);
  if (get().chatId === chatId) newChat(get().workspaceId);
  toast("Chat archived", {
    action: { label: "Undo", onClick: () => void api.archiveChat(chatId, false) },
  });
}

export async function moveChat(chatId: string, workspaceId: string | null): Promise<void> {
  try {
    await api.moveChat(chatId, workspaceId);
    if (get().chatId === chatId) set({ workspaceId });
  } catch (error) {
    showError(error);
  }
}

export async function createWorkspace(name: string): Promise<void> {
  try {
    openWorkspace((await api.createWorkspace(name)).id);
  } catch (error) {
    showError(error);
  }
}

export async function deleteWorkspace(id: string): Promise<void> {
  await api.deleteWorkspace(id);
  if (get().workspaceId === id) {
    // An open chat stays open. It is now in the main list.
    if (get().chatId) set({ workspaceId: null });
    else newChat();
  }
  toast("Workspace deleted");
}

/** Returns null, and says why, if the file cannot be used. */
export async function addFile(workspaceId: string | null, file: File): Promise<FileInfo | null> {
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error(`“${file.name}” is larger than 20 MB.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    return await api.addFile(workspaceId, file.name, bytes);
  } catch (error) {
    showError(error);
    return null;
  }
}

function changeAttachments(chatId: string | null, change: (all: Attachment[]) => Attachment[]) {
  const id = chatId ?? "";
  set(({ attachments }) => ({
    attachments: { ...attachments, [id]: change(attachments[id] ?? []) },
  }));
}

/** Add files to the message being written in the open chat. */
export async function attachFiles(files: File[]): Promise<void> {
  const { chatId, attachments } = get();
  const room = MAX_FILES_PER_MESSAGE - (attachments[chatId ?? ""]?.length ?? 0);
  if (files.length > room) toast(`A message can have ${MAX_FILES_PER_MESSAGE} files.`);
  await Promise.all(
    files.slice(0, Math.max(room, 0)).map(async (file) => {
      const key = crypto.randomUUID();
      changeAttachments(chatId, (all) => [...all, { key, name: file.name, file: null }]);
      const added = await addFile(null, file);
      const removed = !get().attachments[chatId ?? ""]?.some((one) => one.key === key);
      if (added && removed) void api.removeFile(added.id);
      changeAttachments(chatId, (all) =>
        added
          ? all.map((one) => (one.key === key ? { ...one, file: added } : one))
          : all.filter((one) => one.key !== key),
      );
    }),
  );
}

export function detachFile({ key, file }: Attachment): void {
  changeAttachments(get().chatId, (all) => all.filter((one) => one.key !== key));
  if (file) void api.removeFile(file.id);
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

export function setWeb(web: boolean): void {
  localStorage.setItem(WEB, String(web));
  set({ web });
}

function setMakeFile(chatId: string | null, on: boolean): void {
  set(({ makeFile }) => ({ makeFile: { ...makeFile, [chatId ?? ""]: on } }));
}

/** Does nothing in a project, where the model changes the project's own files. */
export function toggleMakeFile(): void {
  const { page, chatId, makeFile } = get();
  if (page === "chat" && !projectOf(get())) setMakeFile(chatId, !makeFile[chatId ?? ""]);
}
