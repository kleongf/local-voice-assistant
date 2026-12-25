import type { Message } from "@shared/types";
import clsx from "clsx";
import { ChevronDown, Sparkle } from "lucide-react";
import { useState } from "react";

/*
 * Adapted from the Reasoning variant of Beautiful UI's ThinkingState
 * (https://beautifului.dev, MIT License). Theirs plays a scripted demo; this
 * one follows the model.
 */
export default function Thinking({ message }: { message: Message }) {
  const working = message.status === "streaming" && message.content === "";
  const [open, setOpen] = useState(false);
  const seconds = Math.max(1, Math.round(message.thinkingMs / 1000));
  const duration =
    seconds < 60
      ? `${seconds} second${seconds === 1 ? "" : "s"}`
      : `${Math.round(seconds / 60)} min`;

  return (
    <div className="mb-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="-mx-1.5 flex w-fit items-center gap-2 rounded-control px-1.5 py-1 text-ink-3 transition-colors duration-100 hover:bg-hover-2"
      >
        <Sparkle size={14} fill="currentColor" strokeWidth={0} className="text-accent-2-ink" />
        {working ? (
          <span
            className="bg-clip-text text-[13px] font-medium text-transparent"
            style={{
              backgroundImage:
                "linear-gradient(90deg, var(--ink-3) 35%, var(--ink) 50%, var(--ink-3) 65%)",
              backgroundSize: "200% 100%",
              animation: "shimmer-text 1.4s linear infinite",
            }}
          >
            Thinking
          </span>
        ) : (
          <span className="text-[13px] font-medium text-ink-2">Thought for {duration}</span>
        )}
        <ChevronDown
          size={14}
          className={clsx("transition-transform duration-300", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          className="mt-1 ml-[5px] border-l-2 border-accent-2-tint py-1 pl-4 text-[13px] leading-relaxed whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]"
          style={{ animation: "fade-up 300ms cubic-bezier(0.23,1,0.32,1) both" }}
        >
          {message.thinking.trim()}
        </div>
      )}
    </div>
  );
}
