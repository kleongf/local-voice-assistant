import type { Danger, Decision, ToolStep } from "@shared/types";
import clsx from "clsx";
import {
  ChevronDown,
  FilePen,
  FilePlus,
  FileText,
  type LucideIcon,
  Search,
  SquareTerminal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { decideStep } from "../store";

const DANGER: Record<Danger, string> = {
  safe: "Not destructive",
  destructive: "May be destructive",
  unknown: "Not sure if destructive",
};

/** What the model asked for. It can be anything, because the model wrote it. */
function argument(step: ToolStep, name: string): string {
  try {
    const value = (JSON.parse(step.arguments) as Record<string, unknown> | null)?.[name];
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

function describe(step: ToolStep): { Icon: LucideIcon; verb: string; what: string } {
  const path = argument(step, "path");
  switch (step.name) {
    case "search_files": {
      const text = argument(step, "text");
      return { Icon: Search, verb: text ? "Search for" : "List the files", what: text };
    }
    case "read_file":
      return { Icon: FileText, verb: "Read", what: path };
    case "edit_file":
      return { Icon: FilePen, verb: "Change", what: path };
    case "write_file":
      return { Icon: FilePlus, verb: "Create", what: path };
    case "run_command":
      return { Icon: SquareTerminal, verb: "Run", what: argument(step, "command") };
    default:
      return { Icon: FileText, verb: "Use", what: step.name };
  }
}

/** One step in the project folder. When it asks, this is where the user decides. */
export default function ProjectCard({ step, running }: { step: ToolStep; running: boolean }) {
  const project = step.project!;
  // The app may have closed in the middle of it.
  const unfinished = project.state === "running" || project.state === "asking";
  const state = unfinished && !running ? "stopped" : project.state;
  const asking = state === "asking";
  const { command, change } = project;
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? (asking || (state === "running" && !!command));
  const { Icon, verb, what } = describe(step);

  let end = "";
  if (state === "declined") end = "Not allowed";
  else if (state === "stopped") end = "Stopped";
  else if (command?.timedOut) end = "Took too long";
  else if (state === "done" && command && command.exitCode !== null) {
    end = command.exitCode === 0 ? "" : `Exit code ${command.exitCode}`;
  } else if (state === "done" && step.failed) end = "Did not work";

  return (
    <div
      className={clsx(
        "my-1.5 overflow-hidden rounded-card border bg-surface text-[13px]",
        asking ? "border-accent shadow-card" : "border-line",
      )}
    >
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setOpen(!shown)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover"
      >
        <Icon
          size={14}
          className={clsx("shrink-0 text-ink-3", state === "running" && "animate-pulse")}
        />
        <span className="shrink-0 text-ink-2">{verb}</span>
        <span title={what} className="min-w-0 flex-1 truncate font-mono text-[12px]">
          {what}
        </span>
        {end && <span className="shrink-0 text-[12px] text-ink-3">{end}</span>}
        <ChevronDown
          size={14}
          className={clsx("shrink-0 text-ink-3 transition-transform", shown && "rotate-180")}
        />
      </button>
      {shown && (
        <div className="border-t border-line">
          {command && (
            <pre className="px-3 py-2 font-mono text-[12px] whitespace-pre-wrap [overflow-wrap:anywhere]">
              <span className="text-ink-3 select-none">$ </span>
              {command.command}
            </pre>
          )}
          {command && command.output && <Output text={command.output} />}
          {change && <Patch patch={change.patch} />}
          {!command && !change && <Output text={step.result} />}
          {command && step.failed && state === "done" && !command.output && (
            <p className="px-3 pb-2 text-[12px] text-ink-3">It wrote nothing.</p>
          )}
        </div>
      )}
      {asking && <Question step={step} />}
    </div>
  );
}

function Question({ step }: { step: ToolStep }) {
  const [sent, setSent] = useState(false);
  const { command, reason, canAlways } = step.project!;
  const decide = (decision: Decision) => {
    setSent(true);
    void decideStep(step.id, decision);
  };
  return (
    <div
      role="group"
      aria-label="Allow this?"
      className="flex flex-wrap items-center gap-2 border-t border-line bg-inset px-3 py-2.5"
    >
      <p className="min-w-40 flex-1 text-[12.5px] text-ink-2">
        {command && (
          <strong
            className={clsx(
              "font-medium",
              command.danger === "destructive" ? "text-red-ink" : "text-ink",
            )}
          >
            {DANGER[command.danger]}.{" "}
          </strong>
        )}
        {reason}
      </p>
      <div className="ml-auto flex flex-wrap gap-2">
        <button
          type="button"
          disabled={sent}
          onClick={() => decide("no")}
          className="h-8 rounded-control px-3 font-medium shadow-btn hover:bg-hover disabled:opacity-50"
        >
          Don’t allow
        </button>
        {canAlways && (
          <button
            type="button"
            disabled={sent}
            title="Runs exactly this command without asking from now on, in every chat of this workspace, even if the files it uses change."
            onClick={() => decide("always")}
            className="h-8 rounded-control px-3 font-medium shadow-btn hover:bg-hover disabled:opacity-50"
          >
            Always allow
          </button>
        )}
        <button
          type="button"
          disabled={sent}
          onClick={() => decide("once")}
          className="h-8 rounded-control bg-accent-fill px-3 font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
        >
          {command ? "Run it" : "Allow"}
        </button>
      </div>
    </div>
  );
}

/** Follows its end while it grows. */
function Output({ text }: { text: string }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={box}
      tabIndex={0}
      className="max-h-60 overflow-auto bg-inset px-3 py-2 font-mono text-[12px] leading-normal whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]"
    >
      {text}
    </pre>
  );
}

function Patch({ patch }: { patch: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label="Change"
      className="max-h-80 overflow-auto py-1.5 font-mono text-[12px] leading-normal"
    >
      {patch.split("\n").map((line, index) => (
        <div
          key={index}
          className={clsx(
            "px-3 whitespace-pre-wrap [overflow-wrap:anywhere]",
            line.startsWith("+") && "patch-added",
            line.startsWith("-") && "patch-removed",
            /^[@\\]/.test(line) && "text-ink-3",
          )}
        >
          {line || " "}
        </div>
      ))}
    </pre>
  );
}
