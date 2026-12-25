import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { type ModelState, SAMPLE_RATE } from "@shared/types";
import type { ChatServer } from "./llm";
import { type ProcessMessage, runPython } from "./process";

export interface PythonSetup {
  python: string;
  /** The folder with our Python scripts. */
  scripts: string;
}

const MAX_RESTARTS = 2;
const RESTART_WINDOW_MS = 5 * 60_000;

/** Keeps one model process running and reports how it is doing. */
abstract class ModelProcess {
  state: ModelState = { state: "starting" };
  private child: ChildProcessWithoutNullStreams | null = null;
  private stopping = false;
  private restarts: number[] = [];
  private lastProblem = "";
  private waiting: { resolve: () => void; reject: (error: Error) => void }[] = [];

  constructor(
    private readonly name: string,
    private readonly script: string,
    private readonly onState: () => void,
    private readonly log: (line: string) => void,
  ) {}

  protected abstract environment(): Record<string, string>;
  protected abstract onMessage(message: ProcessMessage): void;
  protected onStopped(): void {}

  start(setup: PythonSetup): void {
    if (this.child) return;
    this.stopping = false;
    this.lastProblem = "";
    this.setState({ state: "starting" });
    this.child = runPython({
      python: setup.python,
      script: join(setup.scripts, this.script),
      env: { HF_HUB_OFFLINE: "1", ...this.environment() },
      log: (line) => this.log(`[${this.name}] ${line}`),
      onMessage: (message) => {
        if (message.event === "ready") this.setState({ state: "ready" });
        else if (message.event === "error") this.lastProblem = String(message.message);
        else this.onMessage(message);
      },
      onExit: () => this.exited(setup),
    });
  }

  private exited(setup: PythonSetup): void {
    this.child = null;
    this.onStopped();
    if (this.stopping) return;
    const now = Date.now();
    this.restarts = this.restarts.filter((time) => now - time < RESTART_WINDOW_MS);
    // A process that explained why it stopped will only do the same again.
    if (!this.lastProblem && this.restarts.length < MAX_RESTARTS) {
      this.restarts.push(now);
      this.log(`[${this.name}] stopped unexpectedly, restarting`);
      this.start(setup);
      return;
    }
    const message = this.lastProblem || `The ${this.name} model stopped unexpectedly.`;
    this.setState({ state: "error", message });
  }

  stop(): void {
    this.stopping = true;
    this.child?.stdin.end();
  }

  /** Wait until the model can be used. */
  async ready(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.state.state === "ready") return;
    if (this.state.state === "error") throw new Error(this.state.message);
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      signal?.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    });
  }

  protected write(data: Uint8Array): void {
    this.child?.stdin.write(data);
  }

  private setState(state: ModelState): void {
    this.state = state;
    if (state.state !== "starting") {
      const waiting = this.waiting;
      this.waiting = [];
      for (const { resolve, reject } of waiting) {
        if (state.state === "ready") resolve();
        else reject(new Error(state.message));
      }
    }
    this.onState();
  }
}

export class ChatModel extends ModelProcess {
  private port = 0;
  private token = "";

  constructor(onState: () => void, log: (line: string) => void) {
    super("chat", "chat_server.py", onState, log);
  }

  protected environment(): Record<string, string> {
    this.token = randomBytes(24).toString("hex");
    return { ASSISTANT_TOKEN: this.token };
  }

  protected onMessage(message: ProcessMessage): void {
    if (message.event === "listening") this.port = Number(message.port);
  }

  async server(signal: AbortSignal): Promise<ChatServer> {
    await this.ready(signal);
    return { port: this.port, token: this.token };
  }
}

export class SpeechModel extends ModelProcess {
  private pending: { resolve: (text: string) => void; reject: (error: Error) => void }[] = [];

  constructor(onState: () => void, log: (line: string) => void) {
    super("speech", "transcriber.py", onState, log);
  }

  get busy(): boolean {
    return this.pending.length > 0;
  }

  protected environment(): Record<string, string> {
    return {};
  }

  protected onMessage(message: ProcessMessage): void {
    if (message.event !== "result") return;
    const request = this.pending.shift();
    if (typeof message.text === "string") request?.resolve(message.text);
    else request?.reject(new Error(String(message.error)));
  }

  protected override onStopped(): void {
    const pending = this.pending;
    this.pending = [];
    for (const { reject } of pending) {
      reject(new Error("The speech model stopped before it finished."));
    }
  }

  async transcribe(samples: Float32Array): Promise<string> {
    if (samples.length < 0.3 * SAMPLE_RATE) return "";
    await this.ready();
    const header = new Uint8Array(4);
    new DataView(header.buffer).setUint32(0, samples.length, true);
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.write(header);
      this.write(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
    });
  }
}
