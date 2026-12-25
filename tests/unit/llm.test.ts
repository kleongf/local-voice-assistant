import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import {
  buildPrompt as buildWithSystem,
  cleanTitle,
  estimateTokens,
  type HistoryMessage,
  readLines,
  streamAnswer,
  titleFromMessage,
  type TokensUsed,
} from "../../src/main/llm";

function chat(...contents: string[]): HistoryMessage[] {
  return contents.map((content, index) => ({ role: index % 2 ? "assistant" : "user", content }));
}

const buildPrompt = (history: HistoryMessage[], limit?: number) =>
  buildWithSystem("system", history, limit);

test("numbers are not counted as shorter than they are", () => {
  // The real tokenizer makes 1952 tokens of this log.
  const log = Array.from(
    { length: 95 },
    (_, i) => `Day 1, entry ${i}: wind ${(i * 7 + 1) % 30} knots, all well on board.`,
  ).join("\n");
  expect(estimateTokens(log)).toBeGreaterThan(1850);
  expect(estimateTokens(log)).toBeLessThan(2300);
});

describe("buildPrompt", () => {
  test("includes the whole chat when it fits", () => {
    const { messages, trimmed } = buildPrompt(chat("one", "two", "three"));
    expect(messages.map(({ role }) => role)).toEqual(["system", "user", "assistant", "user"]);
    expect(trimmed).toBe(false);
  });

  test("leaves out answers that never got any text", () => {
    const { messages, trimmed } = buildPrompt(chat("one", "", "three"));
    expect(messages.slice(1).map(({ content }) => content)).toEqual(["one", "three"]);
    expect(trimmed).toBe(false);
  });

  test("always keeps the newest message", () => {
    const { messages, trimmed } = buildPrompt(chat("a", "b", "c".repeat(100_000)), 1000);
    expect(messages.slice(1).map(({ content }) => content[0])).toEqual(["c"]);
    expect(trimmed).toBe(true);
  });

  test("a long system prompt is never cut, and leaves less room for the chat", () => {
    const history = chat("a".repeat(900), "b".repeat(900), "c");
    const { messages, trimmed } = buildWithSystem("s".repeat(1500), history, 1000);
    expect(messages.map(({ content }) => content[0])).toEqual(["s", "c"]);
    expect(trimmed).toBe(true);
  });

  test("names the files when the messages that made them are left out", () => {
    const system = (limit: number) =>
      buildWithSystem("system", chat("a".repeat(3000), "b", "c"), limit, {
        fileNames: ["plan.md"],
      }).messages[0]!.content;
    expect(system(100_000)).not.toContain("plan.md");
    expect(system(1000)).toContain("plan.md");
  });

  test("a growing chat stays in the limit and rarely changes its start", () => {
    const limit = 3000;
    const history = chat(...Array.from({ length: 101 }, (_, i) => `${i} `.padEnd(300, "x")));
    const starts: string[] = [];
    for (let length = 1; length <= history.length; length += 2) {
      const { messages } = buildPrompt(history.slice(0, length), limit);
      const size = messages.reduce((sum, { content }) => sum + content.length / 3, 0);
      expect(size).toBeLessThan(limit);
      expect(messages[1]!.role).toBe("user");
      expect(messages.at(-1)!.content).toBe(history[length - 1]!.content);
      starts.push(messages[1]!.content);
    }
    expect(new Set(starts).size).toBeLessThan(10);
  });
});

test("readLines joins pieces that were split anywhere", async () => {
  const bytes = new TextEncoder().encode("data: héllo\n\ndata: wörld\n");
  async function* pieces() {
    for (const byte of bytes) yield await Promise.resolve(Uint8Array.of(byte));
  }
  const lines = [];
  for await (const line of readLines(pieces())) lines.push(line);
  expect(lines).toEqual(["data: héllo", "data: wörld"]);
});

describe("streamAnswer", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function run(respond: (response: ServerResponse) => void) {
    const listening = createServer((_request, response) => respond(response));
    server = listening;
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    const { port } = listening.address() as AddressInfo;
    let text = "";
    const reading: number[] = [];
    const writing: number[] = [];
    const usage: TokensUsed[] = [];
    const { cutOff, calls } = await streamAnswer(
      { port, token: "token" },
      [],
      { thinking: false, signal: AbortSignal.timeout(5000) },
      {
        onDelta: ({ content }) => (text += content),
        onReading: (done) => reading.push(done),
        onWriting: (tokens) => writing.push(tokens),
        onUsage: (used) => usage.push(used),
      },
    );
    return { text, cutOff, reading, writing, calls, usage };
  }
  const delta = (content: string, finish: string | null = null) =>
    `data: ${JSON.stringify({ choices: [{ finish_reason: finish, delta: { content } }] })}\n\n`;

  test("collects the text, the progress, and the reason it ended", async () => {
    const result = await run((response) => {
      response.write(": keepalive 0/2000\n\n: keepalive 512/2000\n\n");
      response.end(`${delta("Hel")}${delta("lo", "length")}data: [DONE]\n\n`);
    });
    expect(result).toMatchObject({ text: "Hello", cutOff: true, reading: [0, 512] });
  });

  test("collects tool calls, and says when one could not be read", async () => {
    const call = { id: "a", function: { name: "read_file", arguments: "{}" }, type: "function" };
    const end = (delta: object) =>
      `data: ${JSON.stringify({ choices: [{ finish_reason: "tool_calls", delta }] })}\n\ndata: [DONE]\n\n`;
    const result = await run((response) => {
      response.end(`: keepalive 1/0\n\n: keepalive 2/0\n\n${end({ tool_calls: [call] })}`);
    });
    expect(result).toMatchObject({
      reading: [],
      writing: [1, 2],
      calls: [{ id: "a", name: "read_file", arguments: "{}" }],
    });
    await expect(run((response) => response.end(end({})))).rejects.toThrow("format wrong");
  });

  test("an answer that ends too early is an error", async () => {
    await expect(run((response) => response.end(delta("Hel")))).rejects.toThrow("stopped before");
    server?.close();
    await expect(
      run((response) => {
        response.write(delta("Hel"));
        setTimeout(() => response.destroy(), 20);
      }),
    ).rejects.toThrow();
  });

  test("reports the tokens used, or counts them itself when it is cut short", async () => {
    const usage = {
      prompt_tokens: 900,
      completion_tokens: 7,
      prompt_tokens_details: { cached_tokens: 600 },
    };
    const whole = await run((response) => {
      const end = `data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`;
      response.end(`: keepalive 512/900\n\n${delta("Hello")}${end}`);
    });
    expect(whole.usage).toEqual([{ read: 300, written: 7 }]);
    server?.close();
    const seen: TokensUsed[] = [];
    const listening = createServer((_request, response) =>
      response.end(`: keepalive 0/80\n\n: keepalive 80/80\n\n${delta("Hel")}${delta("lo")}`),
    );
    server = listening;
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    await expect(
      streamAnswer(
        { port: (listening.address() as AddressInfo).port, token: "" },
        [],
        { thinking: false, signal: AbortSignal.timeout(5000) },
        { onDelta: () => {}, onUsage: (used) => seen.push(used) },
      ),
    ).rejects.toThrow();
    expect(seen).toEqual([{ read: 80, written: 2 }]);
  });

  test("a refused request is an error", async () => {
    await expect(run((response) => response.writeHead(500).end())).rejects.toThrow("(500)");
  });
});

test("titles come from the first line, cut between words", () => {
  expect(titleFromMessage("  Hello   there\nmore")).toBe("Hello there");
  const long = titleFromMessage("Explain the difference between processes and threads in detail");
  expect(long).toBe("Explain the difference between processes and…");
});

test("titles from the model are tidied, or refused", () => {
  expect(cleanTitle('Title: "Binary Search in **Python**."\nand more')).toBe(
    "Binary Search in Python",
  );
  expect(cleanTitle("")).toBeNull();
  expect(cleanTitle("word ".repeat(30))).toBeNull();
});
