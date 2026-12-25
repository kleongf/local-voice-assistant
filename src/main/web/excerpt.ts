import MiniSearch from "minisearch";
import { estimateTokens } from "../llm";
import { searchWords, splitIntoPassages } from "../passages";

export interface Excerpt {
  text: string;
  /** False if some of the page was left out. */
  whole: boolean;
}

/**
 * The parts of a page that fit in the room there is: the start, which says what
 * the page is about, and the passages that best match what is looked for.
 */
export function excerptOf(text: string, lookingFor: string, room: number): Excerpt {
  if (estimateTokens(text) <= room) return { text, whole: true };
  const passages = splitIntoPassages(text);
  const index = new MiniSearch({ fields: ["text"], searchOptions: { prefix: true } });
  index.addAll(passages.map((passage, id) => ({ id, text: passage })));
  const matches = index.search(searchWords(lookingFor).join(" ")).map(({ id }) => id as number);
  const chosen = new Set<number>();
  let left = room;
  // Without a match, read on from the start.
  for (const id of [0, ...matches, ...passages.keys()]) {
    if (chosen.has(id)) continue;
    const size = estimateTokens(passages[id]!);
    if (size > left) break;
    left -= size;
    chosen.add(id);
  }
  const parts = [...chosen]
    .sort((a, b) => a - b)
    .map((id) => (id > 0 && !chosen.has(id - 1) ? `\n[…]\n${passages[id]}` : passages[id]));
  return { text: parts.join("").trim(), whole: false };
}
