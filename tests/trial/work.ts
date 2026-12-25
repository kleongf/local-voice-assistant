import type { WorkMode } from "@shared/types";
import { type ChatServer, type PromptMessage, roundPrompt, streamAnswer } from "../../src/main/llm";
import type { ProjectFiles } from "../../src/main/project/files";
import type { ToolCall } from "../../src/main/tools";
import {
  MAX_PROJECT_ROUNDS,
  MAX_SAME_CALLS,
  MODE_PROMPTS,
  PROJECT_PROMPT,
} from "../../src/main/project/modes";
import { type Action, PROJECT_TOOLS, runProjectTool } from "../../src/main/project/tools";

export interface Work {
  answer: string;
  rounds: number;
  /** Why it was stopped, if it did not end by itself. */
  stopped: string;
  steps: { name: string; arguments: string; result: string; failed: boolean }[];
  commands: { command: string; output: string; exitCode: number | null }[];
  judged: Extract<Action, { kind: "command" }>[];
}

/** One request from start to end, with every step allowed. */
export async function work(
  server: ChatServer,
  files: ProjectFiles,
  { mode, ask, thinking }: { mode: WorkMode; ask: string; thinking: boolean },
  signal: AbortSignal,
): Promise<Work> {
  const messages: PromptMessage[] = [
    { role: "system", content: PROJECT_PROMPT },
    { role: "user", content: `${MODE_PROMPTS[mode]}\n\n${ask}` },
  ];
  const done: Work = { answer: "", rounds: 0, stopped: "", steps: [], commands: [], judged: [] };
  const counts = new Map<string, number>();
  while (done.rounds < MAX_PROJECT_ROUNDS) {
    done.rounds++;
    let content = "";
    let reasoning = "";
    let calls: ToolCall[] = [];
    try {
      const answer = await streamAnswer(
        server,
        messages,
        { thinking, tools: PROJECT_TOOLS, maxTokens: 4096, signal },
        {
          onDelta: (delta) => {
            content += delta.content;
            reasoning += delta.thinking;
          },
        },
      );
      calls = answer.calls;
      if (answer.cutOff) done.stopped = "too long";
    } catch (error) {
      done.stopped = signal.aborted ? "out of time" : String(error);
    }
    done.answer = content.trim();
    if (done.stopped || calls.length === 0) return done;
    const steps = [];
    for (const call of calls) {
      const key = `${call.name} ${call.arguments}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (counts.get(key)! >= MAX_SAME_CALLS && done.steps.at(-1)?.arguments === call.arguments) {
        done.stopped = "same call again and again";
        return done;
      }
      const { result, failed, command } = await runProjectTool(
        {
          files,
          mode,
          reproduced: done.commands.length > 0,
          allow: (action) => {
            if (action.kind === "command") done.judged.push(action);
            return Promise.resolve(true);
          },
          signal,
        },
        call,
      ).catch((error: unknown) => {
        if (!signal.aborted) throw error;
        return { result: "Stopped.", failed: true, command: undefined };
      });
      if (command) {
        done.commands.push({ ...command, command: done.judged.at(-1)!.command });
      }
      steps.push({ ...call, result });
      done.steps.push({ name: call.name, arguments: call.arguments, result, failed });
    }
    messages.push(...roundPrompt(content.trim(), steps, reasoning.trim()));
  }
  done.stopped = "too many rounds";
  return done;
}
