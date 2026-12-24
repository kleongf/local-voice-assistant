import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";

/** One line of JSON from a Python process. */
export type ProcessMessage = { event: string } & Record<string, unknown>;

export interface PythonOptions {
  python: string;
  script: string;
  env?: Record<string, string>;
  log: (line: string) => void;
  onMessage: (message: ProcessMessage) => void;
  /** Called once, after the last message. */
  onExit: (code: number | null) => void;
}

/**
 * Start a Python script that reports with JSON lines on stdout.
 *
 * The script exits when its stdin closes. The system closes it even if this
 * app crashes, so no model is left running in the background.
 */
export function runPython(options: PythonOptions): ChildProcessWithoutNullStreams {
  const child = spawn(options.python, [options.script], {
    stdio: "pipe",
    env: {
      ...process.env,
      PYTHONUNBUFFERED: "1",
      PYTHONDONTWRITEBYTECODE: "1",
      ...options.env,
    },
  });
  createInterface({ input: child.stderr }).on("line", options.log);
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: ProcessMessage;
    try {
      message = JSON.parse(line) as ProcessMessage;
    } catch {
      options.log(line);
      return;
    }
    options.onMessage(message);
  });
  // Writing to a process that has just exited is reported here. The exit
  // itself is handled below.
  child.stdin.on("error", () => {});
  let exited = false;
  const exit = (code: number | null) => {
    if (exited) return;
    exited = true;
    options.onExit(code);
  };
  child.on("error", (error) => {
    options.log(String(error));
    exit(null);
  });
  child.on("close", exit);
  return child;
}
