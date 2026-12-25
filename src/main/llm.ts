import { HISTORY_TOKENS, MAX_ANSWER_TOKENS, SAMPLING } from "./config";

export const MODEL_STOPPED =
  "The chat model stopped before it finished. It is restarting, so try again.";

export interface PromptMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatServer {
  port: number;
  token: string;
}

export interface AnswerEvents {
  /** The model is reading the prompt. */
  onReading?: (done: number, total: number) => void;
  onDelta: (delta: { content: string; thinking: string }) => void;
}

/**
 * A rough count that errs on the high side. English averages about four
 * characters per token, and code and math use shorter ones.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3) + 8;
}

/**
 * Turn a saved chat into a prompt, leaving out the oldest messages if it is
 * too long. Earlier reasoning is never included, as Qwen recommends.
 *
 * The model server remembers what it has read, but only if the next prompt
 * starts the same way. So a chat that outgrows the limit is cut to half of it
 * at once, and then keeps the same start for many messages.
 *
 * What the system prompt takes comes off the limit first. It is never cut.
 */
export function buildPrompt(
  system: string,
  history: Pick<PromptMessage, "role" | "content">[],
  limit = HISTORY_TOKENS,
): { messages: PromptMessage[]; trimmed: boolean } {
  const usable = history.filter((message) => message.content.trim() !== "");
  const sizes = usable.map((message) => estimateTokens(message.content));
  const room = Math.max(limit - estimateTokens(system), 0);
  let used = 0;
  let start = 0;
  sizes.forEach((size, index) => {
    used += size;
    if (used <= room) return;
    // The newest message always goes in, whatever its length.
    while (start < index && used > room / 2) used -= sizes[start++]!;
  });
  // A conversation should not open with an answer to a missing question.
  while (start < usable.length - 1 && usable[start]!.role === "assistant") start++;
  return {
    messages: [
      { role: "system", content: system },
      ...usable.slice(start).map(({ role, content }) => ({ role, content })),
    ],
    trimmed: start > 0,
  };
}

/** Split a stream of bytes into lines, leaving out empty ones. */
export async function* readLines(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      if (line.trim()) yield line.trim();
    }
  }
}

interface StreamChunk {
  choices?: { finish_reason?: string | null; delta?: { content?: string; reasoning?: string } }[];
}

/** Ask for an answer. Returns true if it was cut off at the length limit. */
export async function streamAnswer(
  server: ChatServer,
  messages: PromptMessage[],
  options: { thinking: boolean; maxTokens?: number; signal: AbortSignal },
  { onReading, onDelta }: AnswerEvents,
): Promise<boolean> {
  const mode = options.thinking ? "thinking" : "quick";
  const response = await fetch(`http://127.0.0.1:${server.port}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${server.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messages,
      stream: true,
      ...SAMPLING[mode],
      max_tokens: options.maxTokens ?? MAX_ANSWER_TOKENS[mode],
      chat_template_kwargs: { enable_thinking: options.thinking },
    }),
    signal: options.signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`The chat model answered with an error (${response.status}).`);
  }
  let cutOff = false;
  for await (const line of readLines(response.body)) {
    const reading = /^: keepalive (\d+)\/(\d+)$/.exec(line);
    if (reading) onReading?.(Number(reading[1]), Number(reading[2]));
    if (!line.startsWith("data: ")) continue;
    const event = line.slice("data: ".length);
    if (event === "[DONE]") return cutOff;
    const choice = (JSON.parse(event) as StreamChunk).choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason === "length") cutOff = true;
    const content = choice.delta?.content ?? "";
    const thinking = choice.delta?.reasoning ?? "";
    if (content || thinking) onDelta({ content, thinking });
  }
  throw new Error(MODEL_STOPPED);
}

/** The first line of a message, shortened to fit the sidebar. */
export function titleFromMessage(text: string): string {
  const line = text.trim().split("\n")[0]!.replace(/\s+/g, " ");
  if (line.length <= 48) return line || "New chat";
  const cut = line.slice(0, 48);
  const space = cut.lastIndexOf(" ");
  return `${space > 24 ? cut.slice(0, space) : cut}…`;
}

/** Tidy a title written by the model, or return null if it is not usable. */
export function cleanTitle(text: string): string | null {
  const line = text.trim().split("\n")[0]!;
  const title = line
    .replace(/^#+\s*/, "")
    .replace(/^title:\s*/i, "")
    .replace(/[*_`"“”]/g, "")
    .replace(/[.:\s]+$/, "")
    .trim();
  return title.length >= 2 && title.length <= 60 ? title : null;
}
