import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useStore } from "../store";

/** Shows where the model's memory of the chat turns into a summary. */
export default function SummaryMark({ messageId }: { messageId: string }) {
  const summary = useStore(({ context }) =>
    context?.summarizedBefore === messageId ? context.summary : null,
  );
  const quotes = useStore(({ context }) => context?.quotes) ?? [];
  const [open, setOpen] = useState(false);
  if (!summary) return null;
  return (
    <div className="text-[12.5px]">
      <div className="flex items-center gap-3">
        <span aria-hidden className="h-px flex-1 bg-line-strong" />
        <button
          type="button"
          aria-expanded={open}
          title="The model now reads a summary in place of the messages above, and your short ones word for word."
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 rounded-control px-1.5 py-1 text-ink-3 transition-colors duration-100 hover:bg-hover-2 hover:text-ink"
        >
          The model reads a summary of everything above
          <ChevronDown
            size={14}
            className={clsx("transition-transform duration-300", open && "rotate-180")}
          />
        </button>
        <span aria-hidden className="h-px flex-1 bg-line-strong" />
      </div>
      {open && (
        <div className="mt-2 flex flex-col gap-3 rounded-card border border-line bg-surface px-3.5 py-3 leading-relaxed text-ink-2 [overflow-wrap:anywhere]">
          <section>
            <h3 className="font-medium text-ink">Summary by the model</h3>
            <p className="mt-1 whitespace-pre-wrap">{summary}</p>
          </section>
          {quotes.length > 0 && (
            <section>
              <h3 className="font-medium text-ink">Your messages, word for word</h3>
              <ul className="mt-1 flex flex-col gap-1.5">
                {quotes.map((text, index) =>
                  text === null ? (
                    <li key={index} className="text-ink-3">
                      Longer or older messages, covered by the summary
                    </li>
                  ) : (
                    <li
                      key={index}
                      className="border-l-2 border-line-strong pl-2.5 whitespace-pre-wrap"
                    >
                      {text}
                    </li>
                  ),
                )}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
