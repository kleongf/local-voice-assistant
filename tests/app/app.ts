import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  test as base,
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";

export { expect } from "@playwright/test";

interface LaunchOptions {
  args?: string[];
  env?: Record<string, string>;
  /** A packaged app, instead of the one in out/. */
  executablePath?: string;
}

const PRETEND_MODELS = {
  ASSISTANT_SCRIPTS: resolve("tests/fakes"),
  ASSISTANT_PYTHON: "python3",
};

/** One copy of the app, with its own data folder. */
export class App {
  electron!: ElectronApplication;
  page!: Page;

  constructor(readonly dataFolder: string) {}

  /** Uses the pretend models unless told otherwise. */
  async open(env: Record<string, string> = {}): Promise<void> {
    await this.launch({
      args: [resolve(".")],
      env: { ...PRETEND_MODELS, ...env },
    });
  }

  async launch({ args = [], env, executablePath }: LaunchOptions): Promise<void> {
    this.electron = await electron.launch({
      ...(executablePath && { executablePath }),
      args: [
        ...args,
        // Plays a beep into the microphone.
        "--use-fake-device-for-media-stream",
        // For containers, which often run as root and have no graphics card.
        // Chromium's sandbox refuses to run as root, and without a card about
        // one launch in 20 never drew anything until the GPU was turned off.
        ...(process.platform === "linux" ? ["--no-sandbox", "--disable-gpu"] : []),
      ],
      env: {
        ...(process.env as Record<string, string>),
        ASSISTANT_DATA_DIR: this.dataFolder,
        // To watch a test, run it with ASSISTANT_HIDDEN=0.
        ASSISTANT_HIDDEN: process.env.ASSISTANT_HIDDEN ?? "1",
        ...env,
      },
    });
    // macOS would ask a person for permission here.
    await this.electron.evaluate(({ systemPreferences }) => {
      systemPreferences.askForMediaAccess = () => Promise.resolve(true);
    });
    this.page = await this.electron.firstWindow();
  }

  async close(): Promise<void> {
    await this.electron.close();
  }

  get messageBox(): Locator {
    return this.page.getByRole("textbox", { name: "Message" });
  }

  get microphone(): Locator {
    return this.page.getByRole("button", { name: /Record your voice|Stop recording/ });
  }

  get makeFile(): Locator {
    return this.page.getByRole("button", { name: "Make a file" });
  }

  /** The answers on screen, oldest first. */
  get answers(): Locator {
    return this.page.locator("[data-message-id]:has(.answer)");
  }

  chat(title: string): Locator {
    return this.page.getByRole("navigation").getByRole("button", { name: title, exact: true });
  }

  /** Make the microphone play this recording from the moment it opens. */
  async hear(wav: Buffer): Promise<void> {
    await this.page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
      const context = new AudioContext();
      const buffer = await context.decodeAudioData(bytes.buffer);
      navigator.mediaDevices.getUserMedia = () => {
        const microphone = context.createMediaStreamDestination();
        const recording = new AudioBufferSourceNode(context, { buffer });
        recording.connect(microphone);
        recording.start();
        return Promise.resolve(microphone.stream);
      };
    }, wav.toString("base64"));
  }

  async send(text: string): Promise<void> {
    await this.messageBox.fill(text);
    await this.messageBox.press("Enter");
  }
}

export const test = base.extend<{ app: App }>({
  // eslint-disable-next-line no-empty-pattern
  app: async ({}, provide) => {
    const folder = await mkdtemp(join(tmpdir(), "assistant-test-"));
    const app = new App(folder);
    await provide(app);
    await app.close().catch(() => {});
    await rm(folder, { recursive: true, force: true });
  },
});
