import type { WorkMode } from "@shared/types";
import type { ToolCall } from "../tools";
import { ProjectError, type ProjectFiles } from "./files";
import { judgeCommand, type Verdict } from "./judge";
import { type CommandResult, describeResult, runCommand } from "./run";

const path = { type: "string", description: "Path in the project, such as src/main.ts" };

function tool(
  name: string,
  description: string,
  properties: Record<string, object>,
  optional: string[] = [],
) {
  const required = Object.keys(properties).filter((key) => !optional.includes(key));
  return {
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required } },
  };
}

/** The same in every mode, so that switching does not make the model reread a chat. */
export const PROJECT_TOOLS = [
  tool("search_files", "Find files in the project by name or by the text in them.", {
    text: { type: "string", description: "Exact words to look for. Leave empty to list all files" },
  }),
  tool(
    "read_file",
    "Read a file in the project, with line numbers.",
    { path, start_line: { type: "integer", description: "Where to start. The default is 1" } },
    ["start_line"],
  ),
  tool("edit_file", "Replace one piece of text in a file. Read the file first.", {
    path,
    old_text: { type: "string", description: "Text to replace, copied exactly from the file" },
    new_text: { type: "string", description: "What to put in its place" },
  }),
  tool("write_file", "Create a new file. It cannot replace an existing one.", {
    path,
    content: { type: "string", description: "The whole file" },
  }),
  tool("run_command", "Run one shell command in the project folder, and get its output.", {
    command: { type: "string", description: "For bash. It cannot ask questions while it runs" },
    destructive: {
      type: "boolean",
      description: "true if it could delete, overwrite, or undo something",
    },
  }),
];

export type Action =
  | { kind: "read" }
  | { kind: "edit"; path: string; before: string; after: string }
  | { kind: "command"; command: string; modelSays: boolean; verdict: Verdict };

export interface ProjectResult {
  result: string;
  failed: boolean;
  /** For a command, all of its output. */
  command?: CommandResult;
}

export interface ToolContext {
  files: ProjectFiles;
  mode: WorkMode;
  /** In debug mode, a command has shown the problem, or the user skipped that. */
  reproduced: boolean;
  /** Asks the user if needed, and says if it may go ahead. */
  allow: (action: Exclude<Action, { kind: "read" }>) => Promise<boolean>;
  signal?: AbortSignal;
  /** A command has written something. */
  onOutput?: (text: string) => void;
}

const DECLINED = "The user did not allow this. Do not try it again. Ask what they want instead.";

/** Run a tool call. What the mode does not allow is refused here, not by the model. */
export async function runProjectTool(
  { files, mode, reproduced, allow, signal, onOutput }: ToolContext,
  call: ToolCall,
): Promise<ProjectResult> {
  try {
    const given = JSON.parse(call.arguments) as Record<string, unknown>;
    const get = (key: string): string => {
      const value = given[key];
      if (typeof value !== "string") throw new ProjectError(`${key} is missing.`);
      return value;
    };
    const changes = ["edit_file", "write_file", "run_command"].includes(call.name);
    if (mode === "plan" && changes) {
      throw new ProjectError(
        "Plan mode only allows searching and reading. Write the plan, and the user will start it.",
      );
    }
    if (mode === "debug" && !reproduced && /^(edit|write)_file$/.test(call.name)) {
      throw new ProjectError("First run a command that shows the problem. Then change files.");
    }
    switch (call.name) {
      case "search_files":
        return done(await files.search(get("text")));
      case "read_file":
        return done(await files.read(get("path"), Number(given.start_line ?? 1) || 1));
      case "edit_file": {
        const args = [get("path"), get("old_text"), get("new_text")] as const;
        const plan = await files.planEdit(...args);
        if (!(await allow({ kind: "edit", ...plan }))) return no;
        return done(await files.edit(...args));
      }
      case "write_file": {
        const args = [get("path"), get("content")] as const;
        const plan = { path: args[0], before: "", after: args[1] };
        if (!(await allow({ kind: "edit", ...plan }))) return no;
        return done(await files.create(...args));
      }
      case "run_command": {
        const command = get("command").trim();
        if (!command) throw new ProjectError("command is empty.");
        // Small models sometimes write booleans as text.
        const modelSays = /^true$/i.test(String(given.destructive));
        const verdict = judgeCommand(command, files.folder, modelSays);
        if (!(await allow({ kind: "command", command, modelSays, verdict }))) return no;
        const ran = await runCommand(command, files.folder, { signal, onOutput });
        return { result: describeResult(ran), failed: ran.exitCode !== 0, command: ran };
      }
      default:
        throw new ProjectError(`There is no tool named ${call.name}.`);
    }
  } catch (error) {
    if (!(error instanceof ProjectError || error instanceof SyntaxError)) throw error;
    return { result: `Error: ${error.message}`, failed: true };
  }
}

const no: ProjectResult = { result: DECLINED, failed: true };
const done = (result: string): ProjectResult => ({ result, failed: false });
