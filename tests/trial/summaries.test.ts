import { appendFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rgPath } from "@vscode/ripgrep";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Artifacts } from "../../src/main/artifacts";
import { Assistant } from "../../src/main/assistant";
import { promptedBy } from "../../src/main/context";
import { ChatStore } from "../../src/main/db";
import { buildPrompt, streamAnswer } from "../../src/main/llm";
import { ChatModel } from "../../src/main/models";
import { Projects } from "../../src/main/project/projects";
import { LONG_CHATS } from "./long-chats";

/**
 * What does the real model still know after a chat was summarized twice? Needs
 * a Mac with the model. The answers in the chats are given, so that every run
 * summarizes the same words.
 *
 *   ASSISTANT_PYTHON  the app's Python, with mlx-lm
 *   TRIAL_REPORT      where to write what happened, as JSON lines
 *   TRIAL_ROUNDS      how often to do each chat, 2 if it is not set
 */
const report = process.env.TRIAL_REPORT ?? resolve("summaries-report.jsonl");
const rounds = Number(process.env.TRIAL_ROUNDS ?? 2);
const WAIT = { timeout: 180_000, interval: 100 };

const log = (line: string) => console.error(line);
const model = new ChatModel(() => {}, log);

beforeAll(async () => {
  writeFileSync(report, "");
  model.start({ python: process.env.ASSISTANT_PYTHON ?? "python3", scripts: resolve("python") });
  await model.ready();
}, 180_000);
afterAll(() => model.stop());

const runs = LONG_CHATS.flatMap((chat) =>
  Array.from({ length: rounds }, (_, round) => ({ ...chat, round: round + 1 })),
);

test.each(runs)(
  "$name, round $round",
  async ({ name, parts, asks, round }) => {
    const folder = await mkdtemp(join(tmpdir(), "summaries-"));
    const store = new ChatStore(":memory:");
    const artifacts = new Artifacts(folder, store, () => Promise.resolve(null), {
      onChange: () => {},
      log,
    });
    const assistant = new Assistant(
      store,
      artifacts,
      new Projects(folder, join(folder, "restore"), join(folder, "chats"), rgPath),
      { fetch, searchUrl: "", readPage: () => Promise.reject(new Error("off")), allowLocal: false },
      (signal) => model.server(signal),
      { onMessage: () => {}, onChats: () => {}, onWorkspaces: () => {}, onContext: () => {}, log },
    );
    try {
      const { id } = store.createChat(name);
      const summaries: { text: string; seconds: number }[] = [];
      for (const part of parts) {
        for (const [question, answer] of part) {
          store.addMessage(id, "user", question, "done");
          store.addMessage(id, "assistant", answer, "done");
        }
        const before = store.getSummary(id)?.through ?? 0;
        const started = Date.now();
        assistant.compact(id);
        await vi.waitFor(() => {
          expect(store.getSummary(id)?.through ?? 0).toBeGreaterThan(before);
        }, WAIT);
        const seconds = (Date.now() - started) / 1000;
        summaries.push({ text: store.getSummary(id)!.text, seconds });
        // Until it has read the shorter chat.
        await vi.waitFor(() => expect(assistant.busy).toBe(false), WAIT);
      }

      const { system, tools, earlier } = promptedBy(store, id);
      const question =
        "Answer each question in a few words, as a numbered list, without looking anything up.\n" +
        asks.map(({ ask }, index) => `${index + 1}. ${ask}`).join("\n");
      const history = [...store.getHistory(id), { role: "user" as const, content: question }];
      const { messages } = buildPrompt(system, history, undefined, earlier, tools);
      let answer = "";
      await streamAnswer(
        await model.server(AbortSignal.timeout(60_000)),
        messages,
        { thinking: false, tools, maxTokens: 400, signal: AbortSignal.timeout(180_000) },
        { onDelta: ({ content }) => (answer += content) },
      );
      const lines = new Map(
        [...answer.matchAll(/^\s*(\d+)[.)]\s*(.*)$/gm)].map(([, number, text]) => [
          Number(number),
          text!,
        ]),
      );
      const wrong = asks.flatMap(({ ask, right, saidBy }, index) => {
        const line = lines.get(index + 1) ?? "";
        return right.test(line) ? [] : [{ ask, saidBy, line }];
      });
      const result = { name, round, right: asks.length - wrong.length, of: asks.length, wrong };
      console.log(JSON.stringify(result));
      appendFileSync(report, `${JSON.stringify({ ...result, summaries, answer })}\n`);
      expect(lines.size).toBe(asks.length);
    } finally {
      assistant.close();
      artifacts.close();
      store.close();
      await rm(folder, { recursive: true, force: true });
    }
  },
  10 * 60_000,
);
