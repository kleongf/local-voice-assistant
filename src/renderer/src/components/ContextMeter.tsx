import { Popover } from "@base-ui/react/popover";
import type { ContextKind } from "@shared/types";
import clsx from "clsx";
import { useEffect } from "react";
import { compactChat, loadContext, useStore } from "../store";

const NAMES: Record<ContextKind, string> = {
  instructions: "Built-in instructions and tools",
  workspace: "Workspace instructions and files",
  summary: "Summary of earlier messages",
  quotes: "Your older messages, word for word",
  files: "Attached files",
  messages: "Messages",
};

const round = (tokens: number) => (Math.round(tokens / 10) * 10).toLocaleString("en-US");

/** How full the model's context is, and what fills it. */
export default function ContextMeter() {
  const context = useStore((state) => state.context);
  const chatId = useStore((state) => state.chatId);
  const workspaceId = useStore((state) => state.workspaceId);
  const workspaces = useStore((state) => state.workspaces);
  const lastMessage = useStore(({ messages }) => {
    const last = messages.at(-1);
    return last && `${last.id} ${last.status}`;
  });
  const busy = useStore(({ messages }) =>
    ["waiting", "streaming"].includes(messages.at(-1)?.status ?? ""),
  );
  useEffect(() => void loadContext(), [chatId, workspaceId, workspaces, lastMessage]);

  if (!context) return null;
  const { used, limit, compactFrom, parts, canCompact, compacting } = context;
  const share = Math.min(used / limit, 1);
  const percent = Math.round(share * 100);
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`Context: ${percent}% full${compacting ? ", summarizing" : ""}`}
        title={`Context: ${percent}% full. Shows what the model reads.`}
        className="flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[12px] text-ink-2 tabular-nums transition-colors duration-150 hover:bg-hover hover:text-ink"
      >
        <Ring share={share} working={compacting} />
        <span className="name">{percent}%</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={8} className="z-50">
          <Popover.Popup className="w-80 rounded-card bg-surface p-3.5 text-ink shadow-overlay outline-none">
            <div className="flex items-baseline justify-between gap-3">
              <Popover.Title className="text-[13.5px] font-semibold">Context</Popover.Title>
              <p className="text-[12.5px] text-ink-2">
                about {round(used)} of {round(limit)} tokens
              </p>
            </div>
            <Bar share={share} className="mt-2.5 h-2" />
            <ul className="mt-3 flex flex-col gap-2">
              {parts
                .filter(({ tokens }) => tokens > 0)
                .map(({ kind, tokens }) => (
                  <li key={kind} className="text-[12.5px]">
                    <div className="flex justify-between gap-3">
                      <span className="text-ink-2">{NAMES[kind]}</span>
                      <span className="tabular-nums">{round(tokens)}</span>
                    </div>
                    <Bar share={Math.min(tokens / limit, 1)} className="mt-1 h-1" />
                  </li>
                ))}
            </ul>
            <Popover.Description className="mt-3 text-[12px] text-ink-3">
              This is everything the model reads before it answers. At{" "}
              {Math.round((compactFrom / limit) * 100)}%, it summarizes the older messages, so that
              answers keep starting quickly. You still see the whole chat.
            </Popover.Description>
            {chatId && (
              <button
                type="button"
                disabled={!canCompact || compacting || busy}
                onClick={() => void compactChat()}
                className="mt-3 h-8 w-full rounded-control px-3 text-[13px] font-medium shadow-btn enabled:hover:bg-hover disabled:text-ink-3"
              >
                {compacting
                  ? "Summarizing…"
                  : canCompact || busy
                    ? "Summarize older messages now"
                    : "Not enough to summarize yet"}
              </button>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Bar({ share, className }: { share: number; className: string }) {
  return (
    <div aria-hidden className={clsx("overflow-hidden rounded-full bg-accent-tint", className)}>
      <div className="h-full rounded-full bg-accent" style={{ width: `${share * 100}%` }} />
    </div>
  );
}

function Ring({ share, working }: { share: number; working: boolean }) {
  const length = 2 * Math.PI * 6;
  return (
    <svg
      aria-hidden
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth={2.5}
      className={clsx("-rotate-90", working && "animate-pulse")}
    >
      <circle cx={8} cy={8} r={6} className="stroke-line-strong" />
      <circle
        cx={8}
        cy={8}
        r={6}
        className="stroke-accent transition-[stroke-dashoffset] duration-300"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - share)}
      />
    </svg>
  );
}
