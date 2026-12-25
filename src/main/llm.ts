import type { ToolStep } from "@shared/types";
import { HISTORY_TOKENS, MAX_ANSWER_TOKENS, SAMPLING } from "./config";
import { type ToolCall, TOOLS } from "./tools";

export const MODEL_STOPPED =
  "The chat model stopped before it finished. It is restarting, so try again.";

/** The model server drops a tool call that it cannot make sense of. */
const BROKEN_TOOL_CALL = "The model tried to use a tool but got the format wrong. Try again.";

export interface PromptMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Only within the answer being written, as Qwen recommends. */
  reasoning_content?: string;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

/** A saved message, with what the model did while writing it. */
export interface HistoryMessage extends Pick<PromptMessage, "role" | "content"> {
  steps?: ToolStep[];
}

/** What the model is told about messages that it no longer gets. */
export interface Earlier {
  fileNames?: string[];
  summary?: string;
  /** The user's own words, beside the summary. See quotes.ts. */
  quotes?: (string | null)[];
}

export interface TokensUsed {
  /** Without those the model server still remembered. */
  read: number;
  written: number;
}

export interface ChatServer {
  port: number;
  token: string;
}

export interface AnswerEvents {
  /** The model is reading the prompt. */
  onReading?: (done: number, total: number) => void;
  onDelta: (delta: { content: string; thinking: string }) => void;
  /** The model is writing a tool call, which arrives only when it is complete. */
  onWriting?: (tokens: number) => void;
  /** Called once at the end, also when the answer was stopped or failed. */
  onUsage?: (used: TokensUsed) => void;
}

export interface Answer {
  /** It was cut off at the length limit. */
  cutOff: boolean;
  calls: ToolCall[];
}

/**
 * A rough count that errs on the high side. English averages about four
 * characters per token, and code and math use shorter ones. Every digit is a
 * token of its own, so tables and logs take far more than their length suggests.
 */
export function estimateTokens(text: string): number {
  const digits = text.match(/\d/g)?.length ?? 0;
  return Math.ceil((text.length - digits) / 3) + digits + 8;
}

/** What the model said before some tool calls, the calls, and their results. */
export function roundPrompt(
  content: string,
  steps: Pick<ToolStep, "id" | "name" | "arguments" | "result">[],
  reasoning?: string,
): PromptMessage[] {
  return [
    {
      role: "assistant",
      content,
      ...(reasoning && { reasoning_content: reasoning }),
      tool_calls: steps.map(({ id, name, arguments: given }) => ({
        id,
        type: "function",
        function: { name, arguments: given },
      })),
    },
    ...steps.map(({ id, result }) => ({
      role: "tool" as const,
      content: result,
      tool_call_id: id,
    })),
  ];
}

/** A saved message the way the model first wrote or read it. */
export function messagePrompt({ role, content, steps = [] }: HistoryMessage): PromptMessage[] {
  const prompt: PromptMessage[] = [];
  let from = 0;
  for (const round of new Set(steps.map((step) => step.round))) {
    const together = steps.filter((step) => step.round === round);
    const at = together[0]!.at;
    prompt.push(...roundPrompt(content.slice(from, at).trim(), together));
    from = at;
  }
  const rest = steps.length ? content.slice(from).trim() : content;
  if (rest.trim()) prompt.push({ role, content: rest });
  return prompt;
}

export function promptTokens(prompt: PromptMessage[]): number {
  return prompt.reduce(
    (sum, { content, tool_calls }) =>
      sum + estimateTokens(content + (tool_calls ? JSON.stringify(tool_calls) : "")),
    0,
  );
}

/** What stands in place of the messages that the model no longer gets. */
export function recapOf({ summary, quotes = [] }: Earlier): string {
  if (!summary) return "";
  const intro = "\n\nThe first part of this chat is not shown any more.";
  const recap = `Your summary of it:\n<summary>\n${summary}\n</summary>`;
  if (!quotes.length) return `${intro} ${recap}`;
  const said = quotes.map((text) => (text === null ? "[…]" : `<message>\n${text}\n</message>`));
  return (
    `${intro} These are the user's own messages from it, word for word and oldest first. ` +
    "You have already answered them. […] stands for messages that were left out.\n" +
    `${said.join("\n")}\n\n${recap}\n` +
    "The summary may contain mistakes. Where it differs from the user's messages, trust the messages."
  );
}

/**
 * Turn a saved chat into a prompt, leaving out the oldest messages if it is
 * too long. Earlier reasoning is never included, as Qwen recommends.
 *
 * The model server remembers what it has read, but only if the next prompt
 * starts the same way. So a chat that outgrows the limit is cut to half of it
 * at once, and then keeps the same start for many messages. The model may then
 * have forgotten files it made, so it is told their names.
 *
 * What the system prompt and the tools take comes off the limit first. They are
 * never cut.
 */
export function buildPrompt(
  system: string,
  history: HistoryMessage[],
  limit = HISTORY_TOKENS,
  earlier: Earlier = {},
  tools: object[] = TOOLS,
): { messages: PromptMessage[]; trimmed: boolean; kept: HistoryMessage[] } {
  const usable = history
    .map((message) => ({ message, role: message.role, prompt: messagePrompt(message) }))
    .filter(({ prompt }) => prompt.length > 0);
  const sizes = usable.map(({ prompt }) => promptTokens(prompt));
  const { fileNames = [], summary } = earlier;
  const recap = recapOf(earlier);
  const room = Math.max(limit - estimateTokens(system + recap + JSON.stringify(tools)), 0);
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
  const files =
    (start > 0 || summary) && fileNames.length
      ? `\n- Files you made in this chat: ${fileNames.join(", ")}`
      : "";
  return {
    messages: [
      { role: "system", content: system + files + recap },
      ...usable.slice(start).flatMap(({ prompt }) => prompt),
    ],
    trimmed: start > 0,
    kept: usable.slice(start).map(({ message }) => message),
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
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    prompt_tokens_details?: { cached_tokens: number };
  };
  choices?: {
    finish_reason?: string | null;
    delta?: {
      content?: string;
      reasoning?: string;
      tool_calls?: { id: string; function: { name: string; arguments: string } }[];
    };
  }[];
}

/** Ask for an answer. */
export async function streamAnswer(
  server: ChatServer,
  messages: PromptMessage[],
  options: { thinking: boolean; tools?: object[]; maxTokens?: number; signal: AbortSignal },
  { onReading, onDelta, onWriting, onUsage }: AnswerEvents,
): Promise<Answer> {
  const mode = options.thinking ? "thinking" : "quick";
  const response = await fetch(`http://127.0.0.1:${server.port}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${server.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messages,
      tools: options.tools,
      stream: true,
      stream_options: { include_usage: true },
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
  let triedTool = false;
  const calls: ToolCall[] = [];
  // The server counts exactly, but only once it is done. Until then, this comes
  // close: it sends one piece for each token.
  const used: TokensUsed = { read: 0, written: 0 };
  try {
    for await (const line of readLines(response.body)) {
      const reading = /^: keepalive (\d+)\/(\d+)$/.exec(line);
      if (reading) {
        const [done, total] = [Number(reading[1]), Number(reading[2])];
        // chat_server.py reports the length of a tool call this way.
        if (total === 0) {
          used.written++;
          onWriting?.(done);
        } else {
          used.read = done;
          onReading?.(done, total);
        }
      }
      if (!line.startsWith("data: ")) continue;
      const event = line.slice("data: ".length);
      if (event === "[DONE]") {
        if (triedTool && calls.length === 0) throw new Error(BROKEN_TOOL_CALL);
        return { cutOff, calls };
      }
      const chunk = JSON.parse(event) as StreamChunk;
      if (chunk.usage) {
        const { prompt_tokens, completion_tokens, prompt_tokens_details } = chunk.usage;
        used.read = prompt_tokens - (prompt_tokens_details?.cached_tokens ?? 0);
        used.written = completion_tokens;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason === "length") cutOff = true;
      if (choice.finish_reason === "tool_calls") triedTool = true;
      for (const { id, function: call } of choice.delta?.tool_calls ?? []) {
        calls.push({ id, name: call.name, arguments: call.arguments });
      }
      const content = choice.delta?.content ?? "";
      const thinking = choice.delta?.reasoning ?? "";
      if (content || thinking) {
        used.written++;
        onDelta({ content, thinking });
      }
    }
  } finally {
    onUsage?.(used);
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
