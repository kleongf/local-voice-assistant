import { MAX_QUOTE_TOKENS, QUOTES_TOKENS } from "./config";
import { estimateTokens } from "./llm";

/** Something the user wrote, without the files that came with it. */
export interface Said {
  position: number;
  content: string;
}

/**
 * The user's own short messages up to a position, which stay word for word
 * beside the summary. They hold most names, numbers, and decisions, and a small
 * model gets some of those wrong when it retells them.
 *
 * They are picked afresh from the saved chat each time, so they stay exact
 * however often the chat is summarized. If there are too many, the first ones
 * stay, which often say what the chat is about, and the newest. Null marks a
 * place where messages were left out.
 */
export function quotesFrom(said: Said[], through: number): (string | null)[] {
  const all = said
    .filter(({ position }) => position <= through)
    .map(({ content }) => {
      const text = content.replace(/<\/?(message|summary)>/g, "").trim();
      return { text, size: estimateTokens(text) };
    });
  const kept = new Set<number>();
  let used = 0;
  const keep = (index: number, limit: number): boolean => {
    const { text, size } = all[index]!;
    if (!text || size > MAX_QUOTE_TOKENS || kept.has(index)) return true;
    if (used + size > limit) return false;
    used += size;
    kept.add(index);
    return true;
  };
  for (let index = 0; index < all.length; index++) if (!keep(index, QUOTES_TOKENS / 3)) break;
  for (let index = all.length - 1; index >= 0; index--) if (!keep(index, QUOTES_TOKENS)) break;

  const quotes: (string | null)[] = [];
  all.forEach(({ text }, index) => {
    if (kept.has(index)) quotes.push(text);
    else if (quotes.at(-1) !== null) quotes.push(null);
  });
  return kept.size ? quotes : [];
}
