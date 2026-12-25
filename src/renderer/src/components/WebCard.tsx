import type { WebStep } from "@shared/types";
import clsx from "clsx";
import { ChevronDown, FileText, Globe } from "lucide-react";
import { useState } from "react";

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host.replace(/^www\./, "") : url);

const link = "underline decoration-line-strong underline-offset-2 hover:text-ink";

/** One search or one page. It shows everything that was sent. */
export default function WebCard({ web, running }: { web: WebStep; running: boolean }) {
  const [open, setOpen] = useState(false);
  // The app may have closed in the middle of it.
  const state = web.state === "running" && !running ? "stopped" : web.state;
  const { query, results = [], url } = web;
  const isSearch = url === undefined;
  const Icon = isSearch ? Globe : FileText;

  let end = "";
  if (state === "stopped") end = "Stopped";
  else if (state === "failed") end = "Did not work";
  else if (state === "done" && isSearch) {
    end = results.length === 1 ? "1 result" : `${results.length} results`;
  } else if (state === "done" && web.part) end = "Read in part";

  return (
    <div className="my-1.5 overflow-hidden rounded-card border border-line bg-surface text-[13px]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover"
      >
        <Icon
          size={14}
          className={clsx("shrink-0 text-ink-3", state === "running" && "animate-pulse")}
        />
        <span className="shrink-0 text-ink-2">{isSearch ? "Search the web" : "Read"}</span>
        <span className="min-w-0 flex-1 truncate font-medium">
          {isSearch ? query : web.title ? `${web.title} · ${hostOf(url)}` : hostOf(url)}
        </span>
        {end && <span className="shrink-0 text-[12px] text-ink-3">{end}</span>}
        <ChevronDown
          size={14}
          className={clsx("shrink-0 text-ink-3 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-line px-3 py-2.5 text-ink-2 [overflow-wrap:anywhere]">
          {web.problem && <p>{web.problem}</p>}
          {isSearch && query && <p>Sent to DuckDuckGo: “{query}”</p>}
          {results.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {results.map((result) => (
                <li key={result.url}>
                  <a href={result.url} target="_blank" rel="noreferrer" className={link}>
                    {result.title || result.url}
                  </a>{" "}
                  <span className="text-[12px] text-ink-3">{hostOf(result.url)}</span>
                </li>
              ))}
            </ul>
          )}
          {url && (
            <a href={url} target="_blank" rel="noreferrer" className={link}>
              {url}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
