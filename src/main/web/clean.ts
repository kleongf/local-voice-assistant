/**
 * Make text from the web safe to put in a prompt. The model's own marks, such
 * as <|im_start|> or <tool_call>, would otherwise be read as the real thing,
 * so a page could pretend to be the user or fake a tool call.
 */
export function cleanForPrompt(text: string): string {
  return (
    text
      // Letters that cannot be seen, which can hide a message to the model.
      .replace(/[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069\u200B\u2060\uFEFF]/gu, "")
      .replace(/<(?=\s*(\||\/?\s*(tool_|think|function|parameter|web_)))/gi, "‹")
      .replace(/\|>/g, "|›")
  );
}

/** One line of it. */
export function cleanLine(text: string, limit: number): string {
  const line = cleanForPrompt(text).replace(/\s+/g, " ").trim();
  return line.length > limit ? `${line.slice(0, limit).trimEnd()}…` : line;
}
