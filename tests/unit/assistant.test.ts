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
const say = (text: string, workspaceId: string | null = null, fileIds: string[] = []) => ({
  text,
  workspaceId,
  fileIds,
});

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
    onWorkspaces: () => {},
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
    const { chat } = assistant.send(null, say("  What is 2+2?  "), quick);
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
    const { chat } = assistant.send(null, say("one"), quick);
    const answer = await call(1);
    answer.say("answer");
    answer.finish();
    await vi.waitFor(() => expect(last(chat.id).content).toBe("answer"));
  });

  test("a new message goes ahead of a title that is still being written", async () => {
    const { chat } = assistant.send(null, say("one"), quick);
    (await call(0)).say("answer");
    calls[0]!.finish();
    await call(1);
    assistant.send(chat.id, say("two"), quick);
    const second = await call(2);
    expect(second.prompt.map(({ content }) => content).slice(1)).toEqual(["one", "answer", "two"]);
    expect(store.getChat(chat.id)!.title).toBe("one");
  });

  test("works on one chat at a time, and a waiting one can be stopped", async () => {
    const first = assistant.send(null, say("first"), quick).chat.id;
    const second = assistant.send(null, say("second"), quick).chat.id;
    const third = assistant.send(null, say("third"), quick).chat.id;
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
    const { chat } = assistant.send(null, say("one"), quick);
    await call(0);
    expect(() => assistant.send(chat.id, say("two"), quick)).toThrow("still being answered");
    expect(() => assistant.answerAgain(chat.id, quick)).toThrow("still being answered");
    expect(() => assistant.send("missing", say("two"), quick)).toThrow("no longer exists");
    expect(() => assistant.send(null, say(" \n"), quick)).toThrow("empty");
    expect(store.getMessages(chat.id)).toHaveLength(2);
  });

  test("answering again replaces the last answer", async () => {
    const { chat } = assistant.send(null, say("one"), quick);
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
    const first = assistant.send(null, say("first"), quick).chat.id;
    assistant.send(null, say("second"), quick);
    await call(0);
    assistant.delete(first);
    expect(store.getChat(first)).toBeNull();
    expect((await call(1)).prompt.at(-1)!.content).toBe("second");
  });

  test("files are made, changed, and remembered as the model wrote them", async () => {
    const { chat } = assistant.send(null, say("make a list"), quick);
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

    assistant.send(chat.id, say("thanks"), quick);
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
    const { chat } = assistant.send(null, say("loop"), quick);
    for (let round = 0; round < 8; round++) {
      (await call(round)).finish(false, [{ id: `${round}`, name: "nonsense", arguments: "{}" }]);
    }
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(last(chat.id).error).toContain("kept using tools");
  });

  test("closing keeps the answer so far", async () => {
    const { chat } = assistant.send(null, say("one"), quick);
    (await call(0)).say("so far");
    assistant.close();
    expect(last(chat.id)).toMatchObject({ content: "so far", status: "stopped" });
  });

  test("a workspace's instructions and short files start each of its chats", async () => {
    const { id } = store.createWorkspace("Boats");
    store.updateWorkspace(id, { instructions: "Answer like a pirate." });
    store.addFile(id, "crew.txt", 1, "The captain is Ada.");
    const long = store.addFile(id, "log.txt", 1, `${"Nothing happened. ".repeat(900)}`);
    const inside = assistant.send(null, say("Who leads?", id), quick).chat;
    expect(inside.workspaceId).toBe(id);
    const system = (await call(0)).prompt[0]!.content;
    expect(system).toContain("Answer like a pirate.");
    expect(system).toContain('<file name="crew.txt">\nThe captain is Ada.\n</file>');
    expect(system).toContain("too long to include: “log.txt”");
    expect(system).not.toContain(store.getFileText(long.id).trim());
    expect(last(inside.id).sources).toEqual([{ name: "crew.txt", part: false }]);
    assistant.stop(inside.id);

    assistant.send(null, say("Who leads?"), quick);
    expect((await call(1)).prompt[0]!.content).not.toContain("pirate");
  });

  test("a short attached file is read whole, once", async () => {
    const file = store.addFile(null, "crew.txt", 1, "The captain is Ada.");
    const { chat, messages } = assistant.send(null, say("Who leads?", null, [file.id]), quick);
    expect(messages[0]!.files).toEqual([file]);
    const first = await call(0);
    const asked = '<file name="crew.txt">\nThe captain is Ada.\n</file>\n\nWho leads?';
    expect(first.prompt.at(-1)!.content).toBe(asked);
    expect(last(chat.id).sources).toEqual([{ name: "crew.txt", part: false }]);
    first.say("Ada");
    first.finish();
    (await call(1)).finish();
    // Same start as before, so that the model server can reuse its work, and
    // nothing given twice.
    assistant.send(chat.id, say("Is the captain Ada?"), quick);
    const second = await call(2);
    expect(second.prompt.slice(1).map(({ content }) => content)).toEqual([
      asked,
      "Ada",
      "Is the captain Ada?",
    ]);
    expect(last(chat.id).sources).toEqual([]);
  });

  test("a long file is searched for each question, within a limit", async () => {
    const filler = (n: number) => `Paragraph ${n}. ${"The weather was mild that day. ".repeat(20)}`;
    const parts = Array.from({ length: 200 }, (_, n) => filler(n));
    parts[120] = "Mooring a sailboat costs 42 crowns per night.";
    parts[160] = "The lighthouse keeper is called Ada.";
    const file = store.addFile(null, "handbook.txt", 1, parts.join("\n\n"));
    const { chat } = assistant.send(
      null,
      say("What does mooring a sailboat cost?", null, [file.id]),
      quick,
    );
    const first = await call(0);
    const content = first.prompt.at(-1)!.content;
    expect(content).toContain('<file name="handbook.txt" showing="excerpts only">\nParagraph 0.');
    expect(content).toContain("42 crowns");
    expect(content).not.toContain("Ada");
    expect(content.length / 3).toBeLessThan(3200);
    expect(last(chat.id).sources).toEqual([{ name: "handbook.txt", part: true }]);
    first.say("42");
    first.finish();
    (await call(1)).finish();

    assistant.send(chat.id, say("Who is the lighthouse keeper?"), quick);
    const second = await call(2);
    expect(second.prompt.at(-1)!.content).toContain("called Ada");
    second.say("Ada");
    second.finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));

    assistant.answerAgain(chat.id, quick);
    expect((await call(3)).prompt).toEqual(second.prompt);
  });

  test("a long file is read from the start when the question gives nothing to look for", async () => {
    const text = Array.from({ length: 900 }, (_, n) => `Row ${n} of the table.`).join("\n");
    const file = store.addFile(null, "table.txt", 1, text);
    assistant.send(null, say("Summarize this", null, [file.id]), quick);
    const { content } = (await call(0)).prompt.at(-1)!;
    expect(content).toContain("Row 0 of");
    expect(content).toContain("Row 100 of");
    expect(content).not.toContain("Row 899 of");
    expect(content).not.toContain("[…]");
  });
});
