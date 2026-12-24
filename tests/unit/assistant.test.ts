import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@shared/types";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Artifacts } from "../../src/main/artifacts";
import { Assistant } from "../../src/main/assistant";
import { ChatStore } from "../../src/main/db";
import type { AnswerEvents, PromptMessage } from "../../src/main/llm";
import * as llm from "../../src/main/llm";
import type { ToolCall } from "../../src/main/tools";

/** One request to the pretend model, answered by the test. */
interface Call {
  prompt: PromptMessage[];
  say: (content: string) => void;
  finish: (cutOff?: boolean, calls?: ToolCall[]) => void;
  fail: (error: Error) => void;
}

let folder: string;
let artifacts: Artifacts;
let store: ChatStore;
let assistant: Assistant;
let calls: Call[];
let shown: Message[];

const quick = { thinking: false };

beforeEach(() => {
  calls = [];
  shown = [];
  vi.spyOn(llm, "streamAnswer").mockImplementation(
    (_server, prompt, { signal }, { onDelta }: AnswerEvents) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason as Error));
        calls.push({
          prompt,
          say: (content) => onDelta({ content, thinking: "" }),
          finish: (cutOff = false, calls = []) => resolve({ cutOff, calls }),
          fail: reject,
        });
      }),
  );
  store = new ChatStore(":memory:");
  folder = mkdtempSync(join(tmpdir(), "assistant-files-"));
  artifacts = new Artifacts(folder, store, () => Promise.resolve(null), {
    onChange: () => {},
    log: () => {},
  });
  assistant = new Assistant(store, artifacts, () => Promise.resolve({ port: 1, token: "" }), {
    onMessage: (message) => shown.push(message),
    onChats: () => {},
    log: () => {},
  });
});

afterEach(() => {
  assistant.close();
  artifacts.close();
  store.close();
  rmSync(folder, { recursive: true });
  vi.restoreAllMocks();
});

/** Wait for the request with this number, counting from 0. */
async function call(index: number): Promise<Call> {
  return vi.waitFor(() => calls[index] ?? Promise.reject(new Error("No request yet.")));
}

const last = (chatId: string) => store.getMessages(chatId).at(-1)!;

describe("Assistant", () => {
  test("answers, saves, and then names a new chat", async () => {
    const { chat } = assistant.send(null, "  What is 2+2?  ", quick);
    expect(chat).toMatchObject({ title: "What is 2+2?", busy: true });
    const answer = await call(0);
    expect(answer.prompt.at(-1)).toEqual({ role: "user", content: "What is 2+2?" });
    answer.say("\n\nIt is");
    answer.say(" 4.\n");
    answer.finish();
    const title = await call(1);
    expect(last(chat.id)).toMatchObject({ content: "It is 4.", status: "done" });
    title.say("Simple Addition");
    title.finish();
    await vi.waitFor(() => expect(store.getChat(chat.id)!.title).toBe("Simple Addition"));
    expect(shown.at(-1)).toMatchObject({ content: "It is 4.", status: "done" });
  });

  test("warming up does not get in the way of a real message", async () => {
    void assistant.warmUp();
    expect((await call(0)).prompt[0]!.role).toBe("system");
    const { chat } = assistant.send(null, "one", quick);
    const answer = await call(1);
    answer.say("answer");
    answer.finish();
    await vi.waitFor(() => expect(last(chat.id).content).toBe("answer"));
  });

  test("a new message goes ahead of a title that is still being written", async () => {
    const { chat } = assistant.send(null, "one", quick);
    (await call(0)).say("answer");
    calls[0]!.finish();
    await call(1);
    assistant.send(chat.id, "two", quick);
    const second = await call(2);
    expect(second.prompt.map(({ content }) => content).slice(1)).toEqual(["one", "answer", "two"]);
    expect(store.getChat(chat.id)!.title).toBe("one");
  });

  test("works on one chat at a time, and a waiting one can be stopped", async () => {
    const first = assistant.send(null, "first", quick).chat.id;
    const second = assistant.send(null, "second", quick).chat.id;
    const third = assistant.send(null, "third", quick).chat.id;
    const answer = await call(0);
    answer.say("partial");
    expect(calls).toHaveLength(1);
    assistant.stop(second);
    expect(last(second).status).toBe("stopped");
    expect(last(third).status).toBe("waiting");
    assistant.stop(first);
    expect((await call(1)).prompt.at(-1)!.content).toBe("third");
    expect(last(first)).toMatchObject({ content: "partial", status: "stopped" });
  });

  test("refuses a second message while a chat is being answered", async () => {
    const { chat } = assistant.send(null, "one", quick);
    await call(0);
    expect(() => assistant.send(chat.id, "two", quick)).toThrow("still being answered");
    expect(() => assistant.answerAgain(chat.id, quick)).toThrow("still being answered");
    expect(() => assistant.send("missing", "two", quick)).toThrow("no longer exists");
    expect(() => assistant.send(null, " \n", quick)).toThrow("empty");
    expect(store.getMessages(chat.id)).toHaveLength(2);
  });

  test("answering again replaces the last answer", async () => {
    const { chat } = assistant.send(null, "one", quick);
    (await call(0)).fail(new TypeError("terminated"));
    await vi.waitFor(() => expect(last(chat.id).status).toBe("error"));
    expect(last(chat.id).error).toContain("It is restarting");
    assistant.answerAgain(chat.id, quick);
    const again = await call(1);
    expect(again.prompt.map(({ role }) => role)).toEqual(["system", "user"]);
    again.say("better");
    again.finish(true);
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(last(chat.id).error).toContain("length limit");
    expect(store.getMessages(chat.id)).toHaveLength(2);
  });

  test("deleting a chat stops its answer, and the next one goes on", async () => {
    const first = assistant.send(null, "first", quick).chat.id;
    assistant.send(null, "second", quick);
    await call(0);
    assistant.delete(first);
    expect(store.getChat(first)).toBeNull();
    expect((await call(1)).prompt.at(-1)!.content).toBe("second");
  });

  test("files are made, changed, and remembered as the model wrote them", async () => {
    const { chat } = assistant.send(null, "make a list", quick);
    const first = await call(0);
    first.say("I will make it.\n");
    const write = { name: "list.md", content: "- milk\n- $5 bread" };
    first.finish(false, [{ id: "a", name: "write_file", arguments: JSON.stringify(write) }]);
    const second = await call(1);
    expect(second.prompt.slice(-2)).toMatchObject([
      { role: "assistant", content: "I will make it.", tool_calls: [{ id: "a" }] },
      { role: "tool", content: "Saved list.md. The user can see it.", tool_call_id: "a" },
    ]);
    const edit = { name: "list.md", old_text: "milk", new_text: "$& eggs" };
    second.finish(false, [
      { id: "b", name: "edit_file", arguments: JSON.stringify({ ...edit, old_text: "tea" }) },
      { id: "c", name: "edit_file", arguments: JSON.stringify(edit) },
    ]);
    const third = await call(2);
    expect(third.prompt.at(-2)!.content).toMatch(/^Error: old_text was not found/);
    third.say("\n\nDone.");
    third.finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    const answer = last(chat.id);
    expect(answer.content).toBe("I will make it.\n\nDone.");
    expect(answer.steps.map(({ failed, round }) => [failed, round])).toEqual([
      [false, 0],
      [true, 1],
      [false, 1],
    ]);
    const { artifactId } = answer.steps[0]!;
    expect((await artifacts.read(artifactId!))!.content).toBe("- $& eggs\n- $5 bread");

    assistant.send(chat.id, "thanks", quick);
    const later = await vi.waitFor(() =>
      calls.at(-1)!.prompt.at(-1)!.content === "thanks"
        ? calls.at(-1)!
        : Promise.reject(new Error("No request yet.")),
    );
    // The same start as before, so the model server need not read it again.
    expect(later.prompt.slice(0, third.prompt.length)).toEqual(third.prompt);
    expect(later.prompt.at(-2)).toEqual({ role: "assistant", content: "Done." });
  });

  test("a model that never stops using tools is stopped", async () => {
    const { chat } = assistant.send(null, "loop", quick);
    for (let round = 0; round < 8; round++) {
      (await call(round)).finish(false, [{ id: `${round}`, name: "nonsense", arguments: "{}" }]);
    }
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(last(chat.id).error).toContain("kept using tools");
  });

  test("closing keeps the answer so far", async () => {
    const { chat } = assistant.send(null, "one", quick);
    (await call(0)).say("so far");
    assistant.close();
    expect(last(chat.id)).toMatchObject({ content: "so far", status: "stopped" });
  });
});
