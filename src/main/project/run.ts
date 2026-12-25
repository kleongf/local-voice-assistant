import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import stripAnsi from "strip-ansi";
import { MAX_RESULT_LENGTH } from "./files";

const TIME_LIMIT_MS = 60_000;
/** Of the output that is kept for the user. The model gets far less. */
const MAX_OUTPUT_LENGTH = 200_000;

export interface CommandResult {
  output: string;
  /** Null if it was stopped. */
  exitCode: number | null;
  timedOut: boolean;
}

/** The only settings that a command is given, so that it sees no passwords. */
const PASSED_ON = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "SHELL", "TMPDIR"];

/** Folders in the home folder that hold programs, such as Node from nvm. */
function programFolders(path: string): string[] {
  const home = homedir();
  return (
    path
      .split(":")
      .filter((folder) => folder.startsWith(`${home}/`))
      .map((folder) => (folder.endsWith("/bin") ? dirname(folder) : folder))
      // Never the home folder itself, or a folder that holds much more.
      .filter((folder) => folder.slice(home.length + 1).split("/").length > 1)
  );
}

let started: Promise<void> | null = null;

/** Commands get no network at all until the user can be asked about it. */
function startSandbox(): Promise<void> {
  started ??= SandboxManager.initialize({
    network: { allowedDomains: [], deniedDomains: [] },
    filesystem: { denyRead: [homedir()], allowRead: [], allowWrite: [], denyWrite: [] },
  });
  return started;
}

/**
 * Run a command in the project folder. It can read the folder and the system's
 * programs, but nothing else in the home folder, and can only write in the
 * project folder and in a temporary one.
 */
export async function runCommand(
  command: string,
  folder: string,
  { signal, onOutput }: { signal?: AbortSignal; onOutput?: (text: string) => void } = {},
): Promise<CommandResult> {
  signal?.throwIfAborted();
  await startSandbox();
  const env = Object.fromEntries(
    PASSED_ON.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
  );
  const wrapped = await SandboxManager.wrapWithSandbox(
    command,
    "/bin/bash",
    {
      filesystem: {
        denyRead: [homedir()],
        allowRead: [folder, ...programFolders(env.PATH ?? "")],
        allowWrite: [folder, tmpdir()],
        // Git runs what is in these, later and outside the sandbox.
        denyWrite: [join(folder, ".git/hooks"), join(folder, ".git/config")],
      },
    },
    signal,
    { commandId: randomBytes(16).toString("base64url"), commandText: command },
  );
  return new Promise((resolve, reject) => {
    // Its own group, so that everything it starts can be stopped with it.
    const child = spawn("/bin/bash", ["-c", wrapped], {
      cwd: folder,
      detached: true,
      env: { ...env, CI: "1", NO_COLOR: "1", GIT_PAGER: "cat", PAGER: "cat" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let timedOut = false;
    const stop = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // It has already ended.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, TIME_LIMIT_MS);
    signal?.addEventListener("abort", stop, { once: true });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", (data: string) => {
        // The end says how it went, so the middle is what goes.
        output += data;
        if (output.length > MAX_OUTPUT_LENGTH) {
          output = shortenMiddle(output, MAX_OUTPUT_LENGTH / 2);
        }
        onOutput?.(stripAnsi(data));
      });
    }
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      SandboxManager.cleanupAfterCommand();
    };
    child.on("error", (error) => {
      end();
      reject(error);
    });
    // What it left running in the background would keep its output open.
    child.on("exit", stop);
    child.on("close", (exitCode) => {
      end();
      if (signal?.aborted) reject(signal.reason as Error);
      else resolve({ output: stripAnsi(output).trimEnd(), exitCode, timedOut });
    });
  });
}

export function shortenMiddle(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  const left = text.length - 2 * half;
  return `${text.slice(0, half)}\n[${left} characters are not shown.]\n${text.slice(-half)}`;
}

/** What the model is told about a command. */
export function describeResult({ output, exitCode, timedOut }: CommandResult): string {
  const end = timedOut
    ? `It was stopped after ${TIME_LIMIT_MS / 1000} seconds.`
    : `Exit code ${exitCode ?? "unknown, because it was stopped"}.`;
  return `${output ? shortenMiddle(output, MAX_RESULT_LENGTH) : "(no output)"}\n[${end}]`;
}
