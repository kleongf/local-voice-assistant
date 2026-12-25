import { HISTORY_TOKENS, MAX_SUMMARY_TOKENS } from "./config";
import type { SavedMessage } from "./db";
import {
  buildPrompt,
  type Earlier,
  estimateTokens,
  type HistoryMessage,
  messagePrompt,
  type PromptMessage,
  promptTokens,
  recapOf,
} from "./llm";
import { quotesFrom, type Said } from "./quotes";

/*
 * A chat that gets too long is compacted: the model summarizes it, and from
 * then on gets the summary in place of the older messages, along with the user's
 * own short ones. All messages stay saved and visible.
 */

const REQUEST = `Summarize this whole conversation for yourself, because you will soon lose the older messages and have to carry on from the summary alone.

- Write at most 250 words, as short bullet points, and nothing else.
- Keep what the user wants and prefers, what was decided, and every name, number, and fact that may matter later.
- Quote short pieces of code that are still being worked on, and name the files.
- Write down only what was said. Do not add patterns, guesses, or conclusions of your own.
- Say what is still open.
- If you were given an earlier summary, carry over what still matters.
- Do not use any tools.`;

/** Summarizing less than this gains nothing, because the summary takes room too. */
const WORTH_COMPACTING = 1000;

export interface CompactPlan {
  /** What to send to the model to get the summary. */
  messages: PromptMessage[];
  /** The position of the last message that the summary will stand for. */
  through: number;
  /** The oldest messages were already lost, so the summary cannot cover them. */
  partial: boolean;
  /** About how many tokens the chat takes now. */
  used: number;
}

const sizeOf = (messages: HistoryMessage[]) => promptTokens(messages.flatMap(messagePrompt));

/**
 * Decide which messages to keep word for word, and what to ask the model.
 * Returns null if there is nothing worth summarizing.
 *
 * With a question, this makes room for its answer. Without one, the last
 * exchange always stays, so that it can still be answered again.
 */
export function planCompacting(
  {
    system,
    tools,
    earlier,
    said,
    partial,
  }: { system: string; tools: object[]; earlier: Earlier; said: Said[]; partial: boolean },
  history: SavedMessage[],
  question?: HistoryMessage,
): CompactPlan | null {
  const lastQuestion = history.findLastIndex(({ role }) => role === "user");
  if (lastQuestion < 0) return null;

  const quoteTokens = (quotes: Earlier["quotes"]) =>
    estimateTokens(recapOf({ summary: "-", quotes }));
  const room = Math.max(
    HISTORY_TOKENS -
      estimateTokens(system + JSON.stringify(tools)) -
      MAX_SUMMARY_TOKENS -
      quoteTokens(quotesFrom(said, history.at(-1)!.position)),
    0,
  );
  const asked = question ? sizeOf([question]) : 0;
  let keepFrom = history.length;
  for (let index = lastQuestion; index >= 0; index--) {
    if (history[index]!.role !== "user") continue;
    const size = sizeOf(history.slice(index));
    const isLast = index === lastQuestion;
    // The newest messages matter most, but keeping much of them would soon
    // fill the chat again.
    const fits = size <= (isLast ? 0.7 : 0.25) * room && size + asked <= room;
    if (!fits && !(isLast && !question)) break;
    keepFrom = index;
  }
  if (keepFrom === 0) return null;
  const through = history[keepFrom - 1]!.position;
  // What is quoted afterwards takes room again.
  const quoted = quoteTokens(quotesFrom(said, through)) - quoteTokens(earlier.quotes);
  const saved = sizeOf(history.slice(0, keepFrom)) - quoted;
  if (!question && saved < WORTH_COMPACTING) return null;

  // Starts exactly like the last prompt, which the model server remembers, so
  // that the model hardly has to read anything.
  const last = buildPrompt(
    system,
    history.slice(0, lastQuestion + 1),
    HISTORY_TOKENS,
    earlier,
    tools,
  );
  const messages = [...last.messages, ...history.slice(lastQuestion + 1).flatMap(messagePrompt)];
  return {
    messages: [...messages, { role: "user", content: REQUEST }],
    through,
    partial: partial || last.trimmed,
    used: promptTokens(messages) + estimateTokens(JSON.stringify(tools)),
  };
}

/** Tidy what the model wrote. Empty if it cannot be used. */
export function summaryFrom(text: string): string {
  // The model could otherwise end the summary early in its own prompt.
  return text.replace(/<\/?summary>/g, "").trim();
}
