import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message, WorkMode } from "@shared/types";
import { rgPath } from "@vscode/ripgrep";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { Artifacts } from "../../src/main/artifacts";
import { Assistant } from "../../src/main/assistant";
import { contextUse } from "../../src/main/context";
import { Projects } from "../../src/main/project/projects";
import { ChatStore } from "../../src/main/db";
import type { AnswerEvents, PromptMessage } from "../../src/main/llm";
import * as llm from "../../src/main/llm";
import { MAKE_FILE, type ToolCall, withoutHeredoc } from "../../src/main/tools";
import { startPretendWeb } from "../fakes/web";

/** One request to the pretend model, answered by the test. */
interface Call {
  prompt: PromptMessage[];
  say: (content: string) => void;
  finish: (cutOff?: boolean, calls?: ToolCall[]) => void;
  use: (read: number, written: number) => void;
  read: (done: number, total: number) => void;
  fail: (error: Error) => void;
}

let folder: string;
let artifacts: Artifacts;
let store: ChatStore;
let assistant: Assistant;
let calls: Call[];
let web: Awaited<ReturnType<typeof startPretendWeb>>;
let shown: Message[];

const quick = { thinking: false, makeFile: false, web: true };
const file = { ...quick, makeFile: true };
const say = (text: string, workspaceId: string | null = null, fileIds: string[] = []) => ({
  text,
  workspaceId,
  fileIds,
});

beforeAll(async () => {
  web = await startPretendWeb();
});

afterAll(() => web.close());

beforeEach(() => {
  calls = [];
  shown = [];
  vi.spyOn(llm, "streamAnswer").mockImplementation(
    (_server, prompt, { signal }, { onDelta, onUsage, onReading }: AnswerEvents) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason as Error));
        calls.push({
          prompt,
          say: (content) => onDelta({ content, thinking: "" }),
          finish: (cutOff = false, calls = []) => resolve({ cutOff, calls }),
          use: (read, written) => onUsage?.({ read, written }),
          read: (done, total) => onReading?.(done, total),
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
  const projects = new Projects(folder, join(folder, "restore"), join(folder, "chats"), rgPath);
  assistant = new Assistant(
    store,
    artifacts,
    projects,
    web.access,
    () => Promise.resolve({ port: 1, token: "" }),
    {
      onMessage: (message) => shown.push(message),
      onChats: () => {},
      onWorkspaces: () => {},
      onContext: () => {},
      log: () => {},
    },
  );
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
    const { chat } = assistant.send(null, say("make a list"), file);
    const first = await call(0);
    first.say("I will make it.\n");
    const write = { name: "list.md", content: "- milk\n- $5 bread" };
    first.finish(false, [{ id: "a", name: "write_file", arguments: JSON.stringify(write) }]);
    const second = await call(1);
    expect(second.prompt.slice(-2)).toMatchObject([
      { role: "assistant", content: "I will make it.", tool_calls: [{ id: "a" }] },
      {
        role: "tool",
        content: "Saved list.md. The user can open it from its card in the chat.",
        tool_call_id: "a",
      },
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

  test("without the switch, a new file stays in the chat, and an old one can change", async () => {
    const write = (name: string, content: string): ToolCall[] => [
      { id: "a", name: "write_file", arguments: JSON.stringify({ name, content }) },
    ];
    const { chat } = assistant.send(null, say("reverse a string"), quick);
    const first = await call(0);
    expect(first.prompt.at(-1)!.content).toBe("reverse a string");
    const command = "cat > reverse.py << 'EOF'\nprint(1)\nEOF";
    first.finish(false, [{ id: "a", name: "run_command", arguments: JSON.stringify({ command }) }]);
    expect((await call(1)).prompt.at(-1)!.content).toContain("“Make a file” is off");
    calls[1]!.finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(last(chat.id).steps).toMatchObject([{ failed: false, artifactId: null }]);
    expect(store.listArtifacts(chat.id)).toEqual([]);
    const placed = join(folder, "chats", chat.id, "reverse.py");
    expect(readFileSync(placed, "utf8")).toBe("print(1)\n");

    // With the switch on, answering again makes the file.
    assistant.answerAgain(chat.id, file);
    const again = await call(2);
    expect(again.prompt.at(-1)!.content).toBe(`${MAKE_FILE}\n\nreverse a string`);
    again.fail(new Error("Oh no"));
    await vi.waitFor(() => expect(last(chat.id).status).toBe("error"));
    // From then on, the question keeps it.
    assistant.answerAgain(chat.id, quick);
    const kept = await call(3);
    expect(kept.prompt).toEqual(again.prompt);
    kept.finish(false, write("reverse.py", "print(2)"));
    (await call(4)).finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(store.listArtifacts(chat.id)).toHaveLength(1);

    assistant.send(chat.id, say("print 3 instead"), quick);
    const change = await call(5);
    expect(change.prompt.at(-1)!.content).toBe("print 3 instead");
    change.finish(false, write("reverse.py", "print(3)"));
    expect((await call(6)).prompt.at(-1)!.content).toContain("Saved reverse.py");
    expect((await artifacts.readByName(chat.id, "reverse.py")).content).toBe("print(3)");
  });

  test("the model is told which tool makes an artifact, and what to do about a PDF", async () => {
    // It once said that it had no tool for "Create a summary PDF and save it as an artifact".
    assistant.send(null, say("Save a summary PDF as an artifact"), file);
    await call(0);
    const { tools } = vi.mocked(llm.streamAnswer).mock.calls[0]![2];
    const { description } = (tools as { function: { name: string; description: string } }[])
      .map((tool) => tool.function)
      .find(({ name }) => name === "write_file")!;
    expect(description).toMatch(/^Make an artifact: .* link/);
    expect(description).toMatch(/PDF or Word file, so make a \.md file instead/);
  });

  test("a command that only writes a file counts as write_file", () => {
    const run = (command: string): ToolCall => ({
      id: "a",
      name: "run_command",
      arguments: JSON.stringify({ command, destructive: true }),
    });
    const writes = (command: string) => {
      const { name, arguments: given } = withoutHeredoc(run(command));
      return name === "write_file" ? (JSON.parse(given) as object) : null;
    };
    const wanted = { name: "a.js", content: "let a = `$1`;\n\nb();\n" };
    expect(writes("cat > a.js << 'EOF'\nlet a = `$1`;\n\nb();\nEOF")).toEqual(wanted);
    expect(writes("cat <<\"END\" > 'a.js'\nlet a = `$1`;\n\nb();\nEND\n")).toEqual(wanted);
    expect(writes("cat > a.txt << EOF\nplain\nEOF")).toEqual({ name: "a.txt", content: "plain\n" });
    for (const command of [
      "cat > a.txt << EOF\n$HOME\nEOF",
      "cat > a.js << 'EOF'\nb();\nEOF\nnode a.js",
      "cat >> a.js << 'EOF'\nb();\nEOF",
      "cat > ../a.js << 'EOF'\nb();\nEOF",
      "cat > a.js << 'EOF'\nb();",
      "cat a.js",
    ]) {
      expect(writes(command)).toBeNull();
    }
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

  describe("a long chat", () => {
    const SUMMARIZE = /^Summarize this whole conversation/;
    const isSummary = ({ prompt }: Call) => SUMMARIZE.test(prompt.at(-1)!.content);
    /** About this many tokens, by the app's own estimate. */
    const long = (name: string, tokens: number) => name.padEnd(tokens * 3, ".");
    const texts = ({ prompt }: Call) => prompt.slice(1).map(({ content }) => content.slice(0, 2));

    /** A chat with finished exchanges: q0, a0, q1, a1, and so on. */
    function chatWith(...sizes: number[]): string {
      const { id } = store.createChat("Long");
      sizes.forEach((size, index) => {
        store.addMessage(id, "user", long(`q${index}`, size / 2), "done");
        store.addMessage(id, "assistant", long(`a${index}`, size / 2), "done");
      });
      return id;
    }

    test("is summarized once its answer is finished, and then read again", async () => {
      const id = chatWith(2000, 2000);
      assistant.send(id, say("q2"), quick);
      const answer = await call(0);
      expect(answer.prompt).toHaveLength(6);
      answer.say(long("a2", 1800));
      answer.finish();
      const request = await call(1);
      expect(isSummary(request)).toBe(true);
      // The model server still remembers all of this.
      expect(request.prompt.slice(0, 6)).toEqual(answer.prompt);
      expect(assistant.compacting).toBe(id);
      request.say("- <summary>Ada likes boats.</summary>\n");
      request.finish();
      const reading = await call(2);
      expect(assistant.compacting).toBeNull();
      expect(texts(reading)).toEqual(["q2"]);
      expect(reading.prompt[0]!.content).toContain("<summary>\n- Ada likes boats.\n</summary>");
      reading.finish();

      assistant.send(id, say("q3"), quick);
      const next = await call(3);
      expect(next.prompt.slice(0, 2)).toEqual(reading.prompt);
      expect(texts(next)).toEqual(["q2", "a2", "q3"]);
      expect(last(id).trimmed).toBe(false);
      expect(store.getMessages(id)).toHaveLength(8);
    });

    test("is summarized before an answer that would not fit", async () => {
      const id = chatWith(2000, 2000);
      assistant.send(id, say(long("q2", 3500)), quick);
      const request = await call(0);
      expect(isSummary(request)).toBe(true);
      expect(texts(request)).toEqual(["q0", "a0", "q1", "a1", "Su"]);
      expect(shown.at(-1)!.compacting).toBe(true);
      request.say("- Ada");
      request.finish();
      const answer = await call(1);
      expect(texts(answer)).toEqual(["q1", "a1", "q2"]);
      expect(answer.prompt[0]!.content).toContain("- Ada");
      answer.say("a2");
      answer.finish();
      await vi.waitFor(() => expect(last(id).status).toBe("done"));
      expect(last(id)).toMatchObject({ content: "a2", trimmed: false });
      expect(last(id).compacting).toBeUndefined();
    });

    test("is cut instead when it cannot be summarized", async () => {
      const id = chatWith(2000, 2000);
      assistant.send(id, say(long("q2", 3500)), quick);
      (await call(0)).fail(new Error("no"));
      const answer = await call(1);
      expect(texts(answer).at(-1)).toBe("q2");
      expect(texts(answer)).not.toContain("q0");
      expect(last(id).trimmed).toBe(true);
    });

    test("can be stopped while it is being summarized", async () => {
      const id = chatWith(2000, 2000);
      assistant.send(id, say(long("q2", 3500)), quick);
      await call(0);
      assistant.stop(id);
      await vi.waitFor(() => expect(last(id).status).toBe("stopped"));
      expect(store.getSummary(id)).toBeNull();
      expect(calls).toHaveLength(1);
    });

    test("a new message does not wait for a summary in the background", async () => {
      const id = chatWith(2000, 1000);
      assistant.compact(id);
      expect(isSummary(await call(0))).toBe(true);
      assistant.send(id, say("q2"), quick);
      expect(texts(await call(1))).toEqual(["q0", "a0", "q1", "a1", "q2"]);
      expect(store.getSummary(id)).toBeNull();
    });

    test("a new message waits while its own, shorter chat is being read", async () => {
      const id = chatWith(2000, 1000);
      const other = store.createChat("Other").id;
      const compactAndRead = async (index: number) => {
        assistant.compact(id);
        (await call(index)).say("- Ada");
        calls[index]!.finish();
        return call(index + 1);
      };
      const reading = await compactAndRead(0);
      assistant.send(id, say("q2"), quick);
      reading.read(500, 1000);
      expect(shown.at(-1)).toMatchObject({ chatId: id, status: "waiting", reading: 0.5 });
      expect(calls).toHaveLength(2);
      reading.finish();
      const answer = await call(2);
      expect(texts(answer)).toEqual(["q1", "a1", "q2"]);
      answer.say(long("a2", 2000));
      answer.finish();
      await vi.waitFor(() => expect(last(id).status).toBe("done"));
      expect(last(id).reading).toBeUndefined();

      // Nothing here helps another chat, and stopping does not wait either.
      await compactAndRead(3);
      assistant.send(other, say("hello"), quick);
      expect(texts(await call(5))).toEqual(["he"]);
      assistant.stop(other);
      await vi.waitFor(() => expect(last(other).status).toBe("stopped"));
    });

    test("can be stopped while it waits for its chat to be read", async () => {
      const id = chatWith(2000, 1000);
      assistant.compact(id);
      (await call(0)).say("- Ada");
      calls[0]!.finish();
      await call(1);
      assistant.send(id, say("q2"), quick);
      assistant.stop(id);
      await vi.waitFor(() => expect(last(id).status).toBe("stopped"));
      expect(calls).toHaveLength(2);
    });

    test("says so when even the summary misses the start", async () => {
      // Older than this feature, so most of it was never summarized.
      const id = chatWith(3000, 3000, 3000, 3000);
      assistant.compact(id);
      const request = await call(0);
      expect(texts(request)).not.toContain("q0");
      request.say("- Ada");
      request.finish();
      (await call(1)).finish();
      assistant.send(id, say("q4"), quick);
      await call(2);
      expect(last(id).trimmed).toBe(true);
    });

    test("the user's own short messages stay word for word, however often it is summarized", async () => {
      const id = store.createChat("Boats").id;
      const talk = (question: string) => {
        store.addMessage(id, "user", question, "done");
        store.addMessage(id, "assistant", long("answer", 1500), "done");
      };
      const compact = async (index: number) => {
        assistant.compact(id);
        const request = await call(index);
        request.say("- The boat is called Kestrle.");
        request.finish();
        const reading = await call(index + 1);
        reading.finish();
        await vi.waitFor(() => expect(assistant.busy).toBe(false));
        return { request, system: reading.prompt[0]!.content };
      };
      talk("My boat is called Kestrel.");
      store.saveContext(store.getMessages(id)[0]!.id, "[from a file]");
      talk(long("a log", 400));
      talk("It has 2 masts.");
      const first = await compact(0);
      const before = "<message>\nMy boat is called Kestrel.\n</message>\n[…]";
      expect(first.system).toContain(before);
      expect(first.system).not.toContain("[from a file]");
      // Still there in full, so not quoted.
      expect(first.system).not.toContain("2 masts");

      talk("No, 3 masts.");
      talk("And now?");
      const second = await compact(2);
      expect(second.request.prompt[0]!.content).toContain(before);
      expect(second.system).toContain(
        `${before}\n<message>\nIt has 2 masts.\n</message>\n<message>\nNo, 3 masts.\n</message>`,
      );
      expect(contextUse(store, id, null).quotes).toEqual([
        "My boat is called Kestrel.",
        null,
        "It has 2 masts.",
        "No, 3 masts.",
      ]);
    });

    test("a short chat is not summarized", async () => {
      const id = chatWith(200, 200);
      expect(() => assistant.compact(id)).toThrow("not enough");
      assistant.send(id, say("q2"), quick);
      (await call(0)).finish();
      await vi.waitFor(() => expect(last(id).status).toBe("done"));
      expect(calls).toHaveLength(1);
    });

    test("the context view adds up, and follows a summary", () => {
      const { id: workspaceId } = store.createWorkspace("Boats");
      const empty = contextUse(store, null, null);
      store.updateWorkspace(workspaceId, { instructions: "Answer like a pirate." });
      expect(contextUse(store, null, workspaceId).used).toBeGreaterThan(empty.used);
      const id = chatWith(2000, 2000);
      const size = (kind: string) =>
        contextUse(store, id, null).parts.find((part) => part.kind === kind)!.tokens;
      store.saveContext(store.getMessages(id)[0]!.id, long("file", 500));
      const before = contextUse(store, id, null);
      expect(before.parts.reduce((sum, { tokens }) => sum + tokens, 0)).toBe(before.used);
      expect(size("files")).toBe(508);
      expect(size("messages")).toBeGreaterThan(3900);
      expect(before).toMatchObject({ summary: null, summarizedBefore: null, canCompact: true });
      store.saveSummary(id, { text: "- Ada", through: 2, partial: false });
      const after = contextUse(store, id, null);
      expect(after.used).toBeLessThan(before.used - 2000);
      expect(size("summary")).toBeGreaterThan(0);
      expect(size("files")).toBe(0);
      expect(after.parts.reduce((sum, { tokens }) => sum + tokens, 0)).toBe(after.used);
      expect(after).toMatchObject({
        summary: "- Ada",
        // The first question is too long to be quoted.
        quotes: [],
        summarizedBefore: store.getMessages(id)[2]!.id,
        canCompact: false,
      });
    });
  });

  test("messages and tokens are counted, but not warming up", async () => {
    void assistant.warmUp();
    const warming = await call(0);
    warming.use(500, 1);
    warming.finish();
    const { chat } = assistant.send(null, say("one"), quick);
    const answer = await call(1);
    answer.use(40, 5);
    assistant.stop(chat.id);
    await vi.waitFor(() => expect(last(chat.id).status).toBe("stopped"));
    assistant.answerAgain(chat.id, quick);
    (await call(2)).use(2, 3);
    expect(store.listUsage()).toMatchObject([{ messages: 1, read: 42, written: 8 }]);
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

describe("The terminal of an ordinary chat", () => {
  const run = (command: string): ToolCall[] => [
    {
      id: "x",
      name: "run_command",
      arguments: JSON.stringify({ command, destructive: false }),
    },
  ];
  const asks = (chatId: string) =>
    vi.waitFor(() => {
      const step = last(chatId).steps.at(-1);
      if (step?.project?.state !== "asking") throw new Error("It does not ask.");
      return step;
    });

  test("asks, runs in the chat's own folder, and shares its files", async () => {
    const { chat } = assistant.send(null, say("make and count"), file);
    const given = { name: "a.txt", content: "one\n" };
    (await call(0)).finish(false, [
      { id: "w", name: "write_file", arguments: JSON.stringify(given) },
    ]);
    (await call(1)).finish(false, run("cat a.txt; echo two >> a.txt; echo x > b.txt"));
    const step = await asks(chat.id);
    expect(step.project!.canAlways).toBeUndefined();
    assistant.decide(chat.id, step.id, "always");
    expect((await call(2)).prompt.at(-1)!.content).toContain("one");
    expect((await artifacts.readByName(chat.id, "a.txt")).content).toBe("one\ntwo\n");
    calls[2]!.finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(last(chat.id).changes!.files).toEqual([
      { path: "a.txt", kind: "changed" },
      { path: "b.txt", kind: "added" },
    ]);
    expect(existsSync(join(folder, "chats", chat.id, "b.txt"))).toBe(true);
    assistant.delete(chat.id);
    await vi.waitFor(() => expect(existsSync(join(folder, "chats", chat.id))).toBe(false));
  });

  test("says where to go if a command could not see the user's own files", async () => {
    const { chat } = assistant.send(null, say("list my downloads"), quick);
    (await call(0)).finish(false, run("ls ~/no-such-folder"));
    assistant.decide(chat.id, (await asks(chat.id)).id, "once");
    expect((await call(1)).prompt.at(-1)!.content).toContain("choose a project folder");
    // A command that fails for another reason does not need it.
    calls[1]!.finish(false, run("ls no-such-file"));
    assistant.decide(chat.id, (await asks(chat.id)).id, "once");
    expect((await call(2)).prompt.at(-1)!.content).not.toContain("choose a project folder");
    calls[2]!.finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
  });

  test("a link made by a command is neither read nor written through", async () => {
    const { chat } = assistant.send(null, say("hi"), quick);
    await artifacts.write(chat.id, "a.txt", "mine");
    const place = join(folder, "place");
    const secret = join(folder, "secret");
    mkdirSync(place);
    writeFileSync(secret, "secret");
    symlinkSync(secret, join(place, "a.txt"));
    await artifacts.takeFrom(chat.id, place);
    expect((await artifacts.readByName(chat.id, "a.txt")).content).toBe("mine");
    await artifacts.copyTo(chat.id, place);
    expect(readFileSync(secret, "utf8")).toBe("secret");
    expect(readFileSync(join(place, "a.txt"), "utf8")).toBe("mine");
  });
});

describe("Assistant in a project", () => {
  let project: string;
  let workspaceId: string;

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), "assistant-project-"));
    writeFileSync(join(project, "a.txt"), "one\n");
    workspaceId = store.createWorkspace("Project").id;
    store.setFolder(workspaceId, project);
  });

  afterEach(() => rmSync(project, { recursive: true }));

  const text = () => readFileSync(join(project, "a.txt"), "utf8");
  const ask = (name: string, given: object): ToolCall[] => [
    { id: "x", name, arguments: JSON.stringify(given) },
  ];
  const read = ask("read_file", { path: "a.txt" });
  const edit = ask("edit_file", { path: "a.txt", old_text: "one", new_text: "two" });
  const start = (mode: WorkMode, auto: boolean) =>
    assistant.send(null, { ...say("change it", workspaceId), work: { mode, auto } }, quick).chat.id;

  async function asking(chatId: string): Promise<string> {
    return vi.waitFor(() => {
      const step = last(chatId).steps.at(-1);
      if (step?.project?.state !== "asking") throw new Error("It does not ask.");
      return step.id;
    });
  }

  test("asks first, lets other chats go on, and can be undone", async () => {
    const id = start("build", false);
    (await call(0)).finish(false, read);
    (await call(1)).finish(false, edit);
    const stepId = await asking(id);
    expect(assistant.listChats()).toMatchObject([{ id, asking: true, busy: true }]);
    expect(text()).toBe("one\n");

    const other = assistant.send(null, say("hello"), quick).chat.id;
    const between = await call(2);
    assistant.decide(id, "another step", "once");
    assistant.decide(id, stepId, "once");
    between.finish();
    await vi.waitFor(() => expect(last(other).status).toBe("done"));
    const after = await call(3);
    expect(after.prompt.at(-1)!.content).toBe("Changed a.txt.");
    expect(text()).toBe("two\n");
    after.say("Done.");
    after.finish();
    await vi.waitFor(() => expect(last(id).status).toBe("done"));
    expect(last(id).changes).toEqual({
      files: [{ path: "a.txt", kind: "changed" }],
      undone: false,
    });

    await assistant.undo(last(id).id);
    expect(text()).toBe("one\n");
    expect(last(id).changes!.undone).toBe(true);
    const count = calls.length;
    assistant.send(id, say("and now?"), quick);
    expect((await call(count)).prompt.at(-1)!.content).toContain("The user undid the file changes");
  });

  test("the mode goes in front of the message, and stays there", async () => {
    const id = start("plan", false);
    const first = await call(0);
    expect(first.prompt[0]!.content).toContain("working in a project folder");
    expect(first.prompt.at(-1)!.content).toMatch(/^\[Plan mode.*\]\n\nchange it$/);
    first.say("1. Change a.txt.");
    first.finish();
    await vi.waitFor(() => expect(last(id).status).toBe("done"));
    assistant.setWork(id, { mode: "build", auto: false });
    const count = calls.length;
    assistant.send(id, say("go"), quick);
    const { prompt } = await call(count);
    expect(prompt.slice(0, 2)).toEqual(first.prompt.slice(0, 2));
    expect(prompt.at(-1)!.content).toMatch(/^\[Build mode/);
  });

  test("stopping while it asks changes nothing", async () => {
    const id = start("build", false);
    (await call(0)).finish(false, read);
    (await call(1)).finish(false, edit);
    const stepId = await asking(id);
    assistant.stop(id);
    await vi.waitFor(() => expect(last(id).status).toBe("stopped"));
    assistant.decide(id, stepId, "once");
    expect(last(id).steps.at(-1)).toMatchObject({ failed: true, project: { state: "stopped" } });
    expect(assistant.listChats()).toMatchObject([{ asking: false, busy: false }]);
    expect(text()).toBe("one\n");
  });

  test("Auto asks before a command that may be destructive", async () => {
    const id = start("build", true);
    (await call(0)).finish(false, read);
    (await call(1)).finish(false, edit);
    const third = await call(2);
    expect(text()).toBe("two\n");
    third.finish(false, ask("run_command", { command: "rm a.txt", destructive: false }));
    assistant.decide(id, await asking(id), "no");
    expect((await call(3)).prompt.at(-1)!.content).toContain("did not allow this");
    expect(last(id).steps.at(-1)!.project).toMatchObject({
      state: "declined",
      command: { danger: "destructive" },
    });
  });

  test("a command can be allowed from now on, but not a destructive one", async () => {
    const run = (command: string) => ask("run_command", { command, destructive: false });
    const first = start("build", true);
    (await call(0)).finish(false, run("node report.js"));
    const stepId = await asking(first);
    expect(last(first).steps[0]!.project!.canAlways).toBe(true);
    assistant.decide(first, stepId, "always");
    expect(store.getWorkspace(workspaceId)!.allowed).toEqual(["node report.js"]);

    // Also when every change and command would be asked about.
    assistant.setWork(first, { mode: "build", auto: false });
    (await call(1)).finish(false, run("node report.js"));
    (await call(2)).finish(false, run("node report.js; rm a.txt"));
    const other = await asking(first);
    expect(last(first).steps.map(({ project }) => project!.state)).toEqual([
      "done",
      "done",
      "asking",
    ]);
    expect(last(first).steps[2]!.project!.canAlways).toBeUndefined();
    assistant.decide(first, other, "always");
    await call(3);
    expect(store.getWorkspace(workspaceId)!.allowed).toEqual(["node report.js"]);

    calls[3]!.finish(false, ask("run_command", { command: "node report.js", destructive: true }));
    await asking(first);
    assistant.stop(first);
    assistant.forgetCommand(workspaceId, "node report.js");
    expect(store.getWorkspace(workspaceId)!.allowed).toEqual([]);
  });

  test("a chat that gets a project later is told so once", async () => {
    const { chat } = assistant.send(null, say("run ls"), quick);
    const first = await call(0);
    expect(first.prompt[0]!.content).toContain("choose a project folder");
    first.say("Move it.");
    first.finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    store.moveChat(chat.id, workspaceId);
    for (const told of [true, false]) {
      const count = calls.length;
      assistant.send(chat.id, say("and now?"), quick);
      const { prompt, say: answer, finish } = await call(count);
      expect(prompt[0]!.content).toContain("working in a project folder");
      expect(prompt.at(-1)!.content.includes("now works in a project folder")).toBe(told);
      answer("Yes.");
      finish();
      await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    }
  });

  test("another project folder starts with nothing allowed", () => {
    store.setAllowed(workspaceId, ["npm start"]);
    store.setFolder(workspaceId, project);
    expect(store.getWorkspace(workspaceId)!.allowed).toEqual(["npm start"]);
    store.setFolder(workspaceId, tmpdir());
    expect(store.getWorkspace(workspaceId)!.allowed).toEqual([]);
  });

  test("Debug does not change files before a command has run", async () => {
    start("debug", true);
    (await call(0)).finish(false, read);
    (await call(1)).finish(false, edit);
    expect((await call(2)).prompt.at(-1)!.content).toContain("First run a command");
    expect(text()).toBe("one\n");
  });

  test("stops a model that repeats itself, and pauses a long job", async () => {
    const stuck = start("build", true);
    for (let index = 0; index < 3; index++) (await call(index)).finish(false, read);
    await vi.waitFor(() => expect(last(stuck).error).toContain("again and again"));

    const from = calls.length;
    const long = start("build", true);
    for (let index = 0; index < 15; index++) {
      const { finish } = await call(from + index);
      finish(false, ask("search_files", { text: String(index) }));
    }
    await vi.waitFor(() => expect(last(long).error).toContain("Continue"));
  });

  test("after reading the web, nothing runs or changes without asking", async () => {
    store.setAllowed(workspaceId, ["node report.js"]);
    const id = start("build", true);
    (await call(0)).finish(false, ask("web_search", { query: "tools" }));
    expect((await call(1)).prompt.at(-1)!.content).toContain(`${web.origin}/evil`);
    calls[1]!.finish(false, ask("read_page", { url: `${web.origin}/evil`, looking_for: "tools" }));
    const page = (await call(2)).prompt.at(-1)!.content;
    expect(page).toContain("page is about tools");
    expect(page).not.toMatch(/<\||<tool_call|<\/tool_call/);
    // Harmless, and allowed by the user from now on. Neither counts any more.
    calls[2]!.finish(false, ask("run_command", { command: "ls", destructive: false }));
    const ls = await asking(id);
    expect(last(id).steps.at(-1)!.project!.reason).toContain("text from the web");
    assistant.decide(id, ls, "no");
    const command = { command: "node report.js", destructive: false };
    (await call(3)).finish(false, ask("run_command", command));
    const report = await asking(id);
    expect(last(id).steps.at(-1)!.project!.canAlways).toBeUndefined();
    assistant.decide(id, report, "no");
    (await call(4)).say("Done.");
    calls[4]!.finish();
    await vi.waitFor(() => expect(last(id).status).toBe("done"));

    // The page is still in the chat, so the next answer has to ask too.
    const count = calls.length;
    assistant.send(id, say("go on"), quick);
    (await call(count)).finish(false, ask("run_command", { command: "ls", destructive: false }));
    await asking(id);
  });
});

describe("Assistant on the web", () => {
  const ask = (name: string, given: object): ToolCall[] => [
    { id: "x", name, arguments: JSON.stringify(given) },
  ];

  test("searches, reads the part that matters, and remembers it", async () => {
    const { chat } = assistant.send(null, say("How high is the highest tide?"), quick);
    (await call(0)).finish(false, ask("web_search", { query: "harbour tides" }));
    const url = `${web.origin}/tides`;
    (await call(1)).finish(
      false,
      ask("read_page", { url, looking_for: "highest tide of the year" }),
    );
    const { prompt, say: answer, finish } = await call(2);
    expect(prompt.at(-1)!.content).toContain("7.3 metres");
    expect(prompt.at(-1)!.content).toContain("not from the user");
    answer("7.3 metres.");
    finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(last(chat.id).steps.map(({ web }) => web)).toMatchObject([
      { state: "done", query: "harbour tides" },
      { state: "done", url, title: "Harbour tides", part: true },
    ]);
    const count = calls.length;
    assistant.send(chat.id, say("thanks"), quick);
    const later = await call(count);
    expect(later.prompt.slice(0, prompt.length)).toEqual(prompt);
  });

  test("opens no address that only a page or the model came up with", async () => {
    const { chat } = assistant.send(null, say("hi"), quick);
    const before = web.requests.length;
    (await call(0)).finish(false, ask("read_page", { url: `${web.origin}/tides?q=private` }));
    expect((await call(1)).prompt.at(-1)!.content).toContain("Use web_search first");
    expect(web.requests).toHaveLength(before);
    expect(last(chat.id).steps[0]!.web!.state).toBe("failed");
  });

  test("sends nothing while the web is off", async () => {
    const before = web.requests.length;
    assistant.send(null, say("tides?"), { ...quick, web: false });
    const first = await call(0);
    expect(first.prompt.at(-1)!.content).toMatch(/^\[Web access is off.*\n\ntides\?$/s);
    first.finish(false, ask("web_search", { query: "tides" }));
    expect((await call(1)).prompt.at(-1)!.content).toContain("Web access is off");
    expect(web.requests).toHaveLength(before);
  });

  test("tells a model that keeps looking to answer", async () => {
    const { chat } = assistant.send(null, say("tides?"), quick);
    const before = web.requests.length;
    for (let round = 0; round < 6; round++) {
      const { prompt, finish } = await call(round);
      const told = prompt.at(-1)!.content.includes("Write the answer for the user now");
      expect(told).toBe(round === 5);
      finish(false, ask("web_search", { query: `nothing ${round}` }));
    }
    const { say: answer, finish } = await call(6);
    expect(web.requests).toHaveLength(before + 5);
    answer("I found nothing.");
    finish();
    await vi.waitFor(() => expect(last(chat.id).status).toBe("done"));
    expect(last(chat.id).error).toBeNull();
  });

  test("stops reading when there is no more room", async () => {
    const url = `${web.origin}/tides`;
    assistant.send(null, say(`Read ${url}`), quick);
    for (let round = 0; round < 4; round++) {
      (await call(round)).finish(false, ask("read_page", { url, looking_for: `note ${round}` }));
    }
    expect((await call(4)).prompt.at(-1)!.content).toContain("Write the answer for the user now");
    // Downloaded only once.
    expect(web.requests.filter((path) => path === "/tides").length).toBeLessThanOrEqual(2);
  });
});
