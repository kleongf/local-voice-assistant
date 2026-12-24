import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SetupState } from "@shared/types";
import type { PythonSetup } from "./models";
import { runPython } from "./process";

export interface SetupPaths {
  /** Our Python scripts and lock file. */
  scripts: string;
  /** Where the Python environment lives. */
  environment: string;
  /** The uv program, which installs Python and our packages. */
  uv: string;
  /** Use this Python and install nothing. */
  python?: string;
  /** Reinstall when the lock file changes. Off during development. */
  managed: boolean;
}

/** Install the Python packages if needed, then download the models. */
export async function prepare(
  paths: SetupPaths,
  onState: (state: SetupState) => void,
  log: (line: string) => void,
): Promise<PythonSetup> {
  let python = paths.python;
  if (!python) {
    python = join(paths.environment, "bin", "python");
    const lock = readFileSync(join(paths.scripts, "uv.lock"));
    const wanted = createHash("sha256").update(lock).digest("hex");
    const marker = join(paths.environment, ".installed");
    const installed = existsSync(marker) ? readFileSync(marker, "utf8") : "";
    if (!existsSync(python) || (paths.managed && installed !== wanted)) {
      onState({ state: "installing" });
      await install(paths, log);
      writeFileSync(marker, wanted);
    }
  }
  await downloadModels({ python, scripts: paths.scripts }, onState, log);
  return { python, scripts: paths.scripts };
}

function install(paths: SetupPaths, log: (line: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      paths.uv,
      ["sync", "--frozen", "--project", paths.scripts, ...(paths.managed ? ["--no-dev"] : [])],
      {
        env: { ...process.env, UV_PROJECT_ENVIRONMENT: paths.environment },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stdout.on("data", (data: Buffer) => log(`[setup] ${data.toString().trimEnd()}`));
    child.stderr.on("data", (data: Buffer) => log(`[setup] ${data.toString().trimEnd()}`));
    child.on("error", () => reject(new Error("Could not start uv, which installs Python.")));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error("Could not install the Python packages. Check your connection."));
    });
  });
}

function downloadModels(
  setup: PythonSetup,
  onState: (state: SetupState) => void,
  log: (line: string) => void,
): Promise<void> {
  const progress = new Map<string, { done: number; total: number }>();
  return new Promise((resolve, reject) => {
    let ready = false;
    let problem = "Could not download the models. Check your connection.";
    const child = runPython({
      python: setup.python,
      script: join(setup.scripts, "download_models.py"),
      log: (line) => log(`[download] ${line}`),
      onMessage: (message) => {
        if (message.event === "progress") {
          progress.set(String(message.model), {
            done: Number(message.done),
            total: Number(message.total),
          });
          let done = 0;
          let total = 0;
          for (const model of progress.values()) {
            done += model.done;
            total += model.total;
          }
          onState({ state: "downloading", done, total });
        } else if (message.event === "error") {
          problem = String(message.message);
        } else if (message.event === "ready") {
          ready = true;
          child.stdin.end();
        }
      },
      onExit: () => (ready ? resolve() : reject(new Error(problem))),
    });
  });
}
