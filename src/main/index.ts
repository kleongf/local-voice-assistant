import { appendFileSync, mkdirSync, statSync, truncateSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  protocol,
  session,
  shell,
  systemPreferences,
} from "electron";
import { EVENTS, type Request } from "@shared/channels";
import {
  type AnswerOptions,
  type AppStatus,
  type AssistantApi,
  type NewMessage,
  MAX_RECORDING_SECONDS,
  SAMPLE_RATE,
  type SetupState,
  type Work,
} from "@shared/types";
import {
  MAX_FILE_BYTES,
  MAX_FILE_TEXT,
  MAX_FILES_PER_MESSAGE,
  MAX_FILES_PER_WORKSPACE,
  MAX_INSTRUCTIONS,
} from "@shared/files";
import { ArtifactServer } from "./artifact-server";
import { Artifacts } from "./artifacts";
import { Assistant } from "./assistant";
import { readCloud } from "./cloud";
import { contextUse } from "./context";
import { ChatStore } from "./db";
import { ChatModel, SpeechModel } from "./models";
import { Projects } from "./project/projects";
import { readFileInBackground, readPageInBackground } from "./read-file";
import { SettingsFile } from "./settings";
import { prepare, type SetupPaths } from "./setup";
import { Updates } from "./updates";
import { SEARCH_URL } from "./web/search";
import type { WebAccess } from "./web/tools";

const APP_ORIGIN = "app://assistant";
const MAX_MESSAGE_LENGTH = 200_000;

// Tests use their own data folder, so they never touch real chats.
if (process.env.ASSISTANT_DATA_DIR) app.setPath("userData", process.env.ASSISTANT_DATA_DIR);

// Tests run without a window on screen, a Dock icon, or taking the keyboard, so
// that the Mac can be used meanwhile.
const HIDDEN = process.env.ASSISTANT_HIDDEN === "1";
if (HIDDEN) app.setActivationPolicy?.("prohibited");

if (!app.requestSingleInstanceLock()) app.exit();

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let window: BrowserWindow | null = null;
let setup: SetupState = { state: "checking" };

function createLog(): (line: string) => void {
  const folder = app.getPath("logs");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "assistant.log");
  try {
    if (statSync(file).size > 2_000_000) truncateSync(file);
  } catch {
    // There is no log yet.
  }
  return (line) => {
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
    if (!app.isPackaged) console.log(line);
  };
}

function setupPaths(): SetupPaths {
  const packaged = app.isPackaged;
  const scripts =
    process.env.ASSISTANT_SCRIPTS ??
    join(packaged ? process.resourcesPath : app.getAppPath(), "python");
  return {
    scripts,
    environment: packaged ? join(app.getPath("userData"), "python") : join(scripts, ".venv"),
    uv: packaged ? join(process.resourcesPath, "uv") : "uv",
    python: process.env.ASSISTANT_PYTHON,
    managed: packaged,
  };
}

/** Searches go through Chromium, like those of any browser. */
function webAccess(): WebAccess {
  // Tests bring a small web of their own.
  const testUrl = app.isPackaged ? undefined : process.env.ASSISTANT_SEARCH_URL;
  return {
    fetch: (url, init) => net.fetch(url, init),
    searchUrl: testUrl ?? SEARCH_URL,
    readPage: readPageInBackground,
    allowLocal: testUrl !== undefined,
  };
}

/** Where the window's page comes from. During development, that is Vite. */
function pageUrl(): string {
  const devServer = process.env.ELECTRON_RENDERER_URL;
  return !app.isPackaged && devServer ? devServer : `${APP_ORIGIN}/index.html`;
}

function isOurPage(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  const ours = new URL(pageUrl());
  return url.protocol === ours.protocol && url.host === ours.host;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

function servePage(): void {
  const root = join(import.meta.dirname, "../renderer");
  protocol.handle("app", async (request) => {
    const { host, pathname } = new URL(request.url);
    const file = join(root, decodeURIComponent(pathname));
    if (host !== "assistant" || !file.startsWith(join(root, "/"))) {
      return new Response("Not found", { status: 404 });
    }
    return new Response(await readFile(file), {
      headers: { "Content-Type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream" },
    });
  });
}

/** Rarely, the first try fails for no clear reason, which leaves the window blank. */
async function loadPage(window: BrowserWindow, log: (line: string) => void): Promise<void> {
  for (let attempt = 1; attempt <= 3 && !window.isDestroyed(); attempt++) {
    try {
      await window.loadURL(pageUrl());
      return;
    } catch (error) {
      log(`[window] attempt ${attempt}: ${String(error)}`);
    }
  }
}

/** The page may use the microphone, and nothing else. */
function limitPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((contents, permission, allow, details) => {
    const audioOnly =
      permission === "media" &&
      "mediaTypes" in details &&
      details.mediaTypes?.every((type) => type === "audio") === true;
    allow(
      isOurPage(contents.getURL()) && (audioOnly || permission === "clipboard-sanitized-write"),
    );
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin, details) => {
    if (!isOurPage(origin)) return false;
    if (permission === "media") return details.mediaType === "audio";
    return permission === "clipboard-sanitized-write";
  });
}

function openInBrowser(url: string): void {
  if (URL.canParse(url) && ["https:", "http:", "mailto:"].includes(new URL(url).protocol)) {
    void shell.openExternal(url);
  }
}

function createWindow(log: (line: string) => void, onClosed: () => void): void {
  window = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 520,
    minHeight: 420,
    show: !HIDDEN,
    title: app.getName(),
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 16, y: 17 },
    // Shown at once, in the page's color. Waiting for "ready-to-show" would hide
    // the window for good if the first drawing never finished.
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#17181a" : "#fbfbfc",
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Keep recording and streaming at full speed behind other windows.
      backgroundThrottling: false,
      // Without this, a hidden window sometimes stops drawing.
      offscreen: HIDDEN,
    },
  });
  window.on("closed", () => {
    window = null;
    onClosed();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event) => {
    if (isOurPage(event.url)) return;
    event.preventDefault();
    openInBrowser(event.url);
  });
  void loadPage(window, log);
}

function send(channel: string, value: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, value);
}

function text(value: unknown, limit = 200): string {
  if (typeof value !== "string" || value.length > limit) throw new Error("Invalid text.");
  return value;
}

function checkWork(value: unknown): Work {
  const { mode, auto } = (value ?? {}) as Unvalidated<Work>;
  if (mode !== "plan" && mode !== "build" && mode !== "debug") throw new Error("Invalid mode.");
  return { mode, auto: auto === true };
}

/** What the window sends is checked here, so its types are not assumed. */
type Unchecked<Args extends unknown[]> = { [Index in keyof Args]: unknown };

type Unvalidated<T> = { [Key in keyof T]: unknown };

type Handlers = {
  [Name in Request]: (
    ...args: Unchecked<Parameters<AssistantApi[Name]>>
  ) => Awaited<ReturnType<AssistantApi[Name]>> | ReturnType<AssistantApi[Name]>;
};

function main(): void {
  const log = createLog();
  mkdirSync(app.getPath("userData"), { recursive: true });
  const store = new ChatStore(join(app.getPath("userData"), "chats.db"));

  const settings = new SettingsFile(join(app.getPath("userData"), "settings.json"), log);
  // Also decides the look of menus, and of artifacts, which are pages of their own.
  nativeTheme.themeSource = settings.current.mode;

  const status = (): AppStatus => ({ setup, chat: chat.state, speech: speech.state });
  const statusChanged = () => send(EVENTS.status, status());
  const chat = new ChatModel(() => {
    statusChanged();
    if (chat.state.state === "ready") void assistant.warmUp();
  }, log);
  const speech = new SpeechModel(statusChanged, log);
  const dataFolder = app.getPath("userData");
  const artifacts = new Artifacts(
    join(dataFolder, "artifacts"),
    store,
    () => readCloud(join(dataFolder, "cloud.json")),
    { onChange: () => send(EVENTS.artifacts, null), log },
  );
  const artifactServer = new ArtifactServer(
    join(import.meta.dirname, "../viewer"),
    (id) => artifacts.read(id),
    log,
  );
  const projects = new Projects(
    dataFolder,
    join(dataFolder, "restore"),
    join(dataFolder, "chats"),
    app.isPackaged
      ? join(process.resourcesPath, "rg")
      : join(
          app.getAppPath(),
          `node_modules/@vscode/ripgrep-${process.platform}-${process.arch}/bin/rg`,
        ),
  );
  const web = webAccess();
  const assistant = new Assistant(
    store,
    artifacts,
    projects,
    web,
    (signal) => chat.server(signal),
    {
      onMessage: (message) => send(EVENTS.message, message),
      onChats: (chats) => send(EVENTS.chats, chats),
      onWorkspaces: (workspaces) => send(EVENTS.workspaces, workspaces),
      onContext: (chatId) => send(EVENTS.context, chatId),
      log,
    },
  );

  const updates = new Updates({
    version: app.getVersion(),
    program: app.getPath("exe"),
    packaged: app.isPackaged,
    folder: join(dataFolder, "updates"),
    releases: process.env.ASSISTANT_RELEASES,
    off:
      app.isPackaged || process.env.ASSISTANT_RELEASES ? null : "Only the packaged app can update.",
    isBusy: () => preparing || assistant.busy || speech.busy,
    onChange: (update) => send(EVENTS.update, update),
    quit: () => app.quit(),
    log,
  });

  let preparing = false;
  const startModels = async () => {
    if (preparing) return;
    preparing = true;
    const setSetup = (state: SetupState) => {
      setup = state;
      statusChanged();
    };
    try {
      setSetup({ state: "checking" });
      const python = await prepare(setupPaths(), setSetup, log);
      setSetup({ state: "done" });
      // One after the other, so that their loading peaks do not add up.
      speech.start(python);
      await speech.ready().catch(() => {});
      chat.start(python);
    } catch (error) {
      log(`[setup] ${String(error)}`);
      setSetup({ state: "error", message: (error as Error).message });
    } finally {
      preparing = false;
    }
  };

  const options = (value: unknown): AnswerOptions => {
    const { thinking, makeFile, web } = (value ?? {}) as Unvalidated<AnswerOptions>;
    return { thinking: thinking === true, makeFile: makeFile === true, web: web === true };
  };
  /** Null stands for the main list. */
  const workspace = (id: unknown): string | null => {
    if (id === null) return null;
    if (!store.getWorkspace(text(id))) throw new Error("That workspace no longer exists.");
    return id as string;
  };
  const pickFolder = async (): Promise<string | null> => {
    const { filePaths } = await dialog.showOpenDialog(window!, {
      message: "Choose the folder of your project.",
      buttonLabel: "Choose",
      properties: ["openDirectory", "createDirectory"],
    });
    const folder = filePaths[0];
    if (!folder) return null;
    projects.check(folder);
    return folder;
  };
  const handlers: Handlers = {
    getSettings: () => settings.current,
    changeSettings: (changes) => {
      nativeTheme.themeSource = settings.change(changes).mode;
    },
    getStatus: () => {
      // The window works, so an update that was just installed can stay.
      updates.started(() => settings.current.checkUpdates);
      return status();
    },
    retrySetup: startModels,
    listChats: () => assistant.listChats(),
    searchChats: (query) => store.search(text(query)),
    openChat: (id) => {
      const found = store.getChat(text(id));
      return found && { chat: found, messages: store.getMessages(found.id) };
    },
    renameChat: (id, title) => {
      const name = text(title).trim();
      if (!name) return;
      store.renameChat(text(id), name);
      assistant.chatsChanged();
    },
    deleteChat: (id) => assistant.delete(text(id)),
    saveDraft: (id, draft) => store.saveDraft(text(id), text(draft, MAX_MESSAGE_LENGTH)),
    archiveChat: (id, archived) => {
      store.archiveChat(text(id), archived === true);
      assistant.chatsChanged();
    },
    moveChat: (id, workspaceId) => {
      store.moveChat(text(id), workspace(workspaceId));
      assistant.chatsChanged();
    },
    listWorkspaces: () => store.listWorkspaces(),
    createWorkspace: (name) => {
      const created = store.createWorkspace(text(name, 100).trim() || "New workspace");
      assistant.workspacesChanged();
      return created;
    },
    updateWorkspace: (id, changes) => {
      const { name, instructions } = (changes ?? {}) as Record<string, unknown>;
      store.updateWorkspace(text(id), {
        ...(name !== undefined && text(name, 100).trim() && { name: text(name, 100).trim() }),
        ...(instructions !== undefined && { instructions: text(instructions, MAX_INSTRUCTIONS) }),
      });
      assistant.workspacesChanged();
    },
    deleteWorkspace: (id) => {
      store.deleteWorkspace(text(id));
      assistant.workspacesChanged();
      assistant.chatsChanged();
    },
    chooseFolder: async (id) => {
      const workspaceId = text(id);
      const folder = await pickFolder();
      if (!folder) return;
      store.setFolder(workspaceId, folder);
      assistant.workspacesChanged();
    },
    removeFolder: (id) => {
      store.setFolder(text(id), null);
      assistant.workspacesChanged();
    },
    addFile: async (id, name, bytes) => {
      const workspaceId = workspace(id);
      const fileName = text(name, 300);
      if (!(bytes instanceof Uint8Array)) throw new Error("Invalid file.");
      if (bytes.length > MAX_FILE_BYTES) throw new Error(`“${fileName}” is larger than 20 MB.`);
      const content = await readFileInBackground(fileName, bytes);
      if (content.length > MAX_FILE_TEXT) throw new Error(`“${fileName}” has too much text.`);
      // Checked after reading, because several files can be read at once.
      if (workspaceId !== null) {
        const found = store.getWorkspace(workspaceId);
        if (!found) throw new Error("That workspace no longer exists.");
        if (found.files.length >= MAX_FILES_PER_WORKSPACE) {
          throw new Error(`A workspace can hold ${MAX_FILES_PER_WORKSPACE} files.`);
        }
      }
      const file = store.addFile(workspaceId, fileName, bytes.length, content);
      if (workspaceId !== null) assistant.workspacesChanged();
      return file;
    },
    removeFile: (id) => {
      store.removeFile(text(id));
      assistant.workspacesChanged();
    },
    sendMessage: (id, message, chosen) => {
      const { text: content, fileIds, workspaceId, work } = message as Unvalidated<NewMessage>;
      if (!Array.isArray(fileIds) || fileIds.length > MAX_FILES_PER_MESSAGE) {
        throw new Error("Invalid files.");
      }
      return assistant.send(
        id === null ? null : text(id),
        {
          text: text(content, MAX_MESSAGE_LENGTH),
          fileIds: fileIds.map((fileId) => text(fileId)),
          workspaceId: workspace(workspaceId),
          ...(work !== undefined && { work: checkWork(work) }),
        },
        options(chosen),
      );
    },
    answerAgain: (id, chosen) => assistant.answerAgain(text(id), options(chosen)),
    stopAnswer: (id) => assistant.stop(text(id)),
    setWork: (id, work) => assistant.setWork(text(id), checkWork(work)),
    decideStep: (id, stepId, decision) =>
      assistant.decide(
        text(id),
        text(stepId),
        decision === "once" || decision === "always" ? decision : "no",
      ),
    forgetCommand: (id, command) =>
      assistant.forgetCommand(text(id), text(command, MAX_MESSAGE_LENGTH)),
    undoChanges: (id) => assistant.undo(text(id)),
    getContext: (id, workspaceId) => ({
      ...contextUse(
        store,
        id === null ? null : text(id),
        workspaceId === null ? null : text(workspaceId),
      ),
      compacting: id !== null && assistant.compacting === id,
    }),
    compactChat: (id) => assistant.compact(text(id)),
    getUsage: () => store.listUsage(),
    listArtifacts: (id) => artifacts.list(text(id), (artifact) => artifactServer.link(artifact)),
    showChatFolder: async (id) => {
      const chat = store.getChat(text(id));
      if (chat) await shell.openPath(await projects.chatFolder(chat.id));
    },
    showArtifactInFolder: (id) => {
      const found = store.getArtifact(text(id));
      if (found) shell.showItemInFolder(artifacts.path(found));
    },
    askForMicrophone: () =>
      process.platform === "darwin" ? systemPreferences.askForMediaAccess("microphone") : true,
    openMicrophoneSettings: () =>
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
      ),
    transcribe: (samples) => {
      const limit = (MAX_RECORDING_SECONDS + 5) * SAMPLE_RATE;
      if (!(samples instanceof Float32Array) || samples.length > limit) {
        throw new Error("Invalid recording.");
      }
      store.addUsage({ speechSeconds: samples.length / SAMPLE_RATE });
      return speech.transcribe(samples);
    },
    getUpdate: () => updates.current,
    checkForUpdate: () => updates.check(),
    installUpdate: () => updates.install(),
    cancelUpdate: () => updates.cancel(),
    holdUpdate: (hold) => updates.hold(hold === true),
  };
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(name, (event, ...args: unknown[]) => {
      if (!isOurPage(event.senderFrame?.url ?? "")) throw new Error("Not allowed.");
      return (handler as (...values: unknown[]) => unknown)(...args);
    });
  }

  servePage();
  limitPermissions();
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: "appMenu",
        submenu: [
          { role: "about" },
          {
            label: "Check for Updates…",
            click: () => {
              send(EVENTS.openSettings, null);
              void updates.check();
            },
          },
          { type: "separator" },
          { label: "Settings…", click: () => send(EVENTS.openSettings, null) },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          ...(app.isPackaged ? [] : ([{ role: "reload" }, { role: "toggleDevTools" }] as const)),
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
  const openWindow = () => createWindow(log, () => updates.hold(false));
  // The window lists artifacts by their address, so the port has to be known.
  void artifactServer
    .start()
    .catch((error: unknown) => log(`[artifact server] ${String(error)}`))
    .then(openWindow);
  void artifacts.sync();
  void startModels();

  app.on("activate", () => {
    if (!window) openWindow();
  });
  app.on("second-instance", () => {
    window?.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("will-quit", () => {
    updates.close();
    assistant.close();
    artifacts.close();
    artifactServer.stop();
    chat.stop();
    speech.stop();
    store.close();
  });
}

void app.whenReady().then(main);
