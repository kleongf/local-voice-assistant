import { randomUUID } from "node:crypto";
import type { Message, ToolStep, WorkMode } from "@shared/types";
import { structuredPatch } from "diff";
import type { ToolCall } from "../tools";
import type { ProjectFiles } from "./files";
import { MAX_SAME_CALLS } from "./modes";
import type { RestorePoint } from "./restore";
import { shortenMiddle } from "./run";
import { type Action, runProjectTool } from "./tools";

/** Of a change or an output that is kept with the message. */
const MAX_SHOWN_LENGTH = 60_000;
const MAX_SHOWN_OUTPUT = 20_000;

/** What the model is told if a step never got to its end. */
const INTERRUPTED = "The user stopped this before it was finished.";

const FROM_WEB = "This chat has text from the web, so every change and command asks first.";

export interface Host {
  /** Looked up for every step, because the user can switch while the model works. */
  isAuto: () => boolean;
  /** What the user has allowed from now on. Null if this is not a project. */
  allowed: () => string[] | null;
  /** Something from the web is in the chat, and may be what the model is following. */
  hasReadWeb: () => boolean;
  /** Resolves once the user has decided. */
  ask: (step: ToolStep) => Promise<boolean>;
  /** Something small has changed, such as a command's output. */
  show: () => void;
  save: () => void;
}

/** The work of one answer on a project, step by step. */
export class ProjectAnswer {
  private last = "";
  private repeats = 0;
  /** Why the files cannot be put back later, if so. */
  private unprotected = "";

  constructor(
    private readonly files: ProjectFiles,
    private readonly restore: RestorePoint,
    private readonly mode: WorkMode,
    private readonly message: Message,
    /** An earlier answer has already shown the problem. */
    private reproduced: boolean,
    private readonly host: Host,
    private readonly signal: AbortSignal,
  ) {}

  /** True if the model asks for the same thing again and again. */
  isStuck(call: ToolCall): boolean {
    const key = `${call.name} ${call.arguments}`;
    this.repeats = key === this.last ? this.repeats + 1 : 1;
    this.last = key;
    return this.repeats >= MAX_SAME_CALLS;
  }

  /** Adds a step to the message, and does what the model asked for. */
  async run(call: ToolCall, at: number, round: number): Promise<ToolStep> {
    const project: NonNullable<ToolStep["project"]> = { state: "running" };
    const step: ToolStep = {
      ...call,
      // The user's decision names the step, so it has to be a new ID.
      id: randomUUID(),
      result: INTERRUPTED,
      failed: true,
      artifactId: null,
      at,
      round,
      project,
    };
    this.message.steps = [...this.message.steps, step];
    this.host.save();
    let mayHaveChanged = false;
    try {
      const { result, failed, command } = await runProjectTool(
        {
          files: this.files,
          mode: this.mode,
          reproduced: this.reproduced,
          signal: this.signal,
          allow: async (action) => {
            const allowed = await this.allow(action, step);
            mayHaveChanged = allowed;
            return allowed;
          },
          onOutput: (text) => {
            const shown = project.command!;
            shown.output = shortenMiddle(shown.output + text, MAX_SHOWN_OUTPUT);
            this.host.show();
          },
        },
        call,
      );
      Object.assign(step, { result, failed });
      if (command) {
        this.reproduced = true;
        Object.assign(project.command!, {
          ...command,
          output: shortenMiddle(command.output, MAX_SHOWN_OUTPUT),
        });
      }
      if (project.state === "running") project.state = "done";
    } finally {
      if (project.state === "running" || project.state === "asking") project.state = "stopped";
      if (mayHaveChanged && !this.unprotected) {
        await this.restore.after();
        const { changes } = this.restore;
        this.message.changes = changes.length ? { files: changes, undone: false } : null;
      }
      this.host.save();
    }
    return step;
  }

  private async allow(action: Exclude<Action, { kind: "read" }>, step: ToolStep) {
    const project = step.project!;
    if (action.kind === "edit") {
      project.change = { path: action.path, patch: patchOf(action.before, action.after) };
    } else {
      const { command, verdict } = action;
      project.command = {
        command,
        danger: verdict.tag,
        output: "",
        exitCode: null,
        timedOut: false,
      };
    }
    await this.protect();
    const flagged = action.kind === "command" && action.verdict.tag !== "safe";
    // One that may be destructive always asks, whatever was allowed before.
    const allowed = this.host.allowed();
    // A page could have told the model to do this, so nothing goes by itself.
    const fromWeb = this.host.hasReadWeb();
    const mayAlways =
      !fromWeb &&
      allowed &&
      action.kind === "command" &&
      action.verdict.tag !== "destructive" &&
      !this.unprotected;
    const asks = !this.host.isAuto() || fromWeb || flagged || this.unprotected;
    if (asks && !(mayAlways && allowed.includes(action.command))) {
      if (mayAlways) project.canAlways = true;
      const reasons = [
        flagged ? action.verdict.reason : "",
        fromWeb ? FROM_WEB : "",
        this.unprotected,
      ].filter(Boolean);
      if (reasons.length) project.reason = reasons.join(" ");
      project.state = "asking";
      this.host.save();
      if (!(await this.host.ask(step))) {
        project.state = "declined";
        return false;
      }
      project.state = "running";
      // The user may have changed files in the meantime. Those edits are not
      // the model's, and have to survive an undo.
      await this.protect();
    }
    this.host.save();
    return true;
  }

  private async protect(): Promise<void> {
    if (this.unprotected) return;
    try {
      await this.restore.before();
    } catch (error) {
      this.unprotected = `This can’t be undone later. ${(error as Error).message}`;
    }
  }
}

/** Only the lines that change, with a few around them. */
function patchOf(before: string, after: string): string {
  const { hunks } = structuredPatch("", "", before, after, "", "", { context: 3 });
  const lines = hunks.flatMap(({ oldStart, newStart, lines }) => [
    `@@ line ${newStart || oldStart} @@`,
    ...lines,
  ]);
  return shortenMiddle(lines.join("\n"), MAX_SHOWN_LENGTH);
}
