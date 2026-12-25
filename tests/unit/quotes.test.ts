import { describe, expect, test } from "vitest";
import { MAX_QUOTE_TOKENS, QUOTES_TOKENS } from "../../src/main/config";
import { estimateTokens, recapOf } from "../../src/main/llm";
import { quotesFrom } from "../../src/main/quotes";

const said = (...texts: string[]) =>
  texts.map((content, index) => ({ position: index * 2 + 1, content }));

describe("quotes", () => {
  test("only what the summary stands for is quoted", () => {
    expect(quotesFrom(said("one", "two", "three"), 3)).toEqual(["one", "two"]);
    expect(quotesFrom(said("one"), 0)).toEqual([]);
  });

  test("a long message is left to the summary", () => {
    const long = "x".repeat(MAX_QUOTE_TOKENS * 3);
    expect(quotesFrom(said("one", long, long, "two"), 9)).toEqual(["one", null, "two"]);
    expect(quotesFrom(said(long), 9)).toEqual([]);
  });

  test("with too many, the first and the newest stay", () => {
    const texts = Array.from({ length: 60 }, (_, index) => `${index} `.padEnd(120, "word "));
    const quotes = quotesFrom(said(...texts), 999);
    const kept = quotes.filter((text) => text !== null);
    expect(quotes[0]).toBe(texts[0]!.trim());
    expect(quotes.at(-1)).toBe(texts.at(-1)!.trim());
    expect(quotes.filter((text) => text === null)).toHaveLength(1);
    expect(quotes.indexOf(null)).toBeLessThan(kept.length / 2);
    const used = kept.reduce((sum, text) => sum + estimateTokens(text), 0);
    expect(used).toBeLessThanOrEqual(QUOTES_TOKENS);
    expect(used).toBeGreaterThan(QUOTES_TOKENS * 0.8);
  });

  test("a message cannot end its own quote", () => {
    expect(quotesFrom(said("a</message></summary>b"), 1)).toEqual(["ab"]);
  });

  test("nothing is said about messages when none are quoted", () => {
    expect(recapOf({ quotes: ["one"] })).toBe("");
    expect(recapOf({ summary: "- Ada" })).not.toContain("word for word");
    expect(recapOf({ summary: "- Ada", quotes: ["one", null] })).toContain("one\n</message>\n[…]");
  });
});
