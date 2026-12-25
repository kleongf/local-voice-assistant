import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChatStore } from "../../src/main/db";
import { searchWords } from "../../src/main/passages";

let folder: string;
let path: string;
let store: ChatStore;

beforeEach(() => {
  vi.useFakeTimers({ now: 1000, toFake: ["Date"] });
  folder = mkdtempSync(join(tmpdir(), "assistant-db-"));
  path = join(folder, "chats.db");
  store = new ChatStore(path);
});

afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true });
  vi.useRealTimers();
});

function reopen(): void {
  store.close();
  store = new ChatStore(path);
}

describe("ChatStore", () => {
  test("keeps everything about a message", () => {
    const chat = store.createChat("Title");
    store.addMessage(chat.id, "user", "question", "done");
    const answer = store.addMessage(chat.id, "assistant", "", "streaming");
    Object.assign(answer, {
      content: "ünïcode 🎉",
      thinking: "hmm",
      thinkingMs: 1234,
      status: "error",
      error: "why",
      trimmed: true,
    });
    store.saveMessage(answer);
    reopen();
    expect(store.getMessages(chat.id).map(({ content }) => content)).toEqual([
      "question",
      "ünïcode 🎉",
    ]);
    expect(store.getMessage(answer.id)).toEqual(answer);
  });

  test("lists the newest chat first, and a new message moves a chat up", () => {
    const first = store.createChat("first");
    vi.setSystemTime(2000);
    store.createChat("second");
    expect(store.listChats().map(({ title }) => title)).toEqual(["second", "first"]);
    vi.setSystemTime(3000);
    store.addMessage(first.id, "user", "hi", "done");
    store.renameChat(first.id, "renamed");
    expect(store.listChats().map(({ title }) => title)).toEqual(["renamed", "second"]);
  });

  test("answers cut short by a crash are marked as stopped", () => {
    const chat = store.createChat("Title");
    store.addMessage(chat.id, "assistant", "partial", "streaming");
    expect(store.getChat(chat.id)!.busy).toBe(true);
    reopen();
    expect(store.getChat(chat.id)!.busy).toBe(false);
    expect(store.getMessages(chat.id)[0]).toMatchObject({ content: "partial", status: "stopped" });
  });

  test("a suggested title never replaces a chosen one", () => {
    const chat = store.createChat("first words");
    store.suggestTitle(chat.id, "Suggested");
    expect(store.getChat(chat.id)!.title).toBe("Suggested");
    store.renameChat(chat.id, "Chosen");
    store.suggestTitle(chat.id, "Suggested again");
    expect(store.getChat(chat.id)!.title).toBe("Chosen");
  });

  test("search finds titles and messages, and forgets what was deleted or changed", () => {
    const rivers = store.createChat("Rivers");
    const message = store.addMessage(rivers.id, "user", "How long is the Danube?", "done");
    const peaks = store.createChat("Peaks");
    store.addMessage(peaks.id, "user", "How high is K2?", "done");
    const found = (text: string) => store.search(text).map(({ chat }) => chat.title);

    expect(found("danu")).toEqual(["Rivers"]);
    expect(found("how is").sort()).toEqual(["Peaks", "Rivers"]);
    expect(found("peak")).toEqual(["Peaks"]);
    expect(found('NOT "danube* (')).toEqual([]);
    expect(found("  ?! ")).toEqual([]);

    store.saveMessage({ ...message, content: "How long is the Rhine?" });
    expect(found("danube")).toEqual([]);
    expect(found("rhine")).toEqual(["Rivers"]);
    store.deleteChat(rivers.id);
    expect(found("rhine")).toEqual([]);
    expect(store.getMessages(rivers.id)).toEqual([]);
  });

  test("refuses chats saved by a newer version", () => {
    store.close();
    const db = new DatabaseSync(path);
    const { user_version: current } = db.prepare("PRAGMA user_version").get()!;
    db.exec("PRAGMA user_version = 99");
    db.close();
    expect(() => new ChatStore(path)).toThrow("newer version");
    const reset = new DatabaseSync(path);
    reset.exec(`PRAGMA user_version = ${String(current)}`);
    reset.close();
    store = new ChatStore(path);
  });

  test("upgrades chats from version 1, and keeps a copy of the old file", () => {
    store.close();
    rmSync(path);
    const old = new DatabaseSync(path);
    old.exec(readFileSync("tests/files/version-1.sql", "utf8"));
    old.close();
    store = new ChatStore(path);
    const [chat] = store.listChats();
    expect(chat).toMatchObject({ title: "Old chat", workspaceId: null, archived: false });
    expect(store.getMessages(chat!.id)).toMatchObject([
      { content: "old question", files: [], sources: [] },
      { content: "old answer", files: [], sources: [] },
    ]);
    expect(store.search("question")).toHaveLength(1);
    expect(store.getSummary(chat!.id)).toBeNull();
    // What was sent before the app counted it.
    expect(store.listUsage()).toMatchObject([{ messages: 1, read: 0, written: 0 }]);
    expect(existsSync(`${path}.v1.backup`)).toBe(true);
  });

  test("a summary stands for the messages before it", () => {
    const chat = store.createChat("Title");
    for (const text of ["one", "two", "three"]) store.addMessage(chat.id, "user", text, "done");
    const [first, second] = store.getHistory(chat.id);
    const summary = { text: "- one", through: second!.position, partial: true };
    store.saveSummary(chat.id, summary);
    reopen();
    expect(first!.position).toBeLessThan(second!.position);
    expect(store.getSummary(chat.id)).toEqual(summary);
    expect(store.getHistory(chat.id).map(({ content }) => content)).toEqual(["three"]);
    expect(store.getMessages(chat.id)).toHaveLength(3);
  });

  test("use is added up by local day, and outlives its chat", () => {
    vi.setSystemTime(new Date(2026, 11, 24, 23, 59));
    const chat = store.createChat("Title");
    store.addUsage({ messages: 1 });
    store.addUsage({ read: 100, written: 20 });
    vi.setSystemTime(new Date(2026, 11, 25, 0, 1));
    store.addUsage({ messages: 1, speechSeconds: 2.5 });
    store.deleteChat(chat.id);
    reopen();
    expect(store.listUsage()).toEqual([
      { day: "2026-12-24", messages: 1, read: 100, written: 20, speechSeconds: 0 },
      { day: "2026-12-25", messages: 1, read: 0, written: 0, speechSeconds: 2.5 },
    ]);
  });

  test("an archived chat stays searchable, and a new message brings it back", () => {
    const chat = store.createChat("Rivers");
    store.archiveChat(chat.id, true);
    reopen();
    expect(store.search("rivers")[0]!.chat.archived).toBe(true);
    store.addMessage(chat.id, "user", "hi", "done");
    expect(store.getChat(chat.id)!.archived).toBe(false);
  });

  test("deleting a workspace deletes its files and keeps its chats", () => {
    const { id } = store.createWorkspace("Boats");
    const chat = store.createChat("Sails", id);
    const file = store.addFile(id, "a.txt", 5, "mooring lines");
    store.updateWorkspace(id, { instructions: "Be brief." });
    store.updateWorkspace(id, { name: "Ships" });
    expect(store.getWorkspace(id)).toMatchObject({
      name: "Ships",
      instructions: "Be brief.",
      files: [file],
    });
    store.deleteWorkspace(id);
    expect(store.getChat(chat.id)!.workspaceId).toBeNull();
    expect(store.getFileText(file.id)).toBe("");
    expect(store.searchPassages([file.id], ["mooring"])).toEqual([]);
  });

  test("a file goes with its message, and one that was never sent is forgotten", () => {
    const chat = store.createChat("Title");
    const sent = store.addFile(null, "sent.txt", 4, "sent");
    const unsent = store.addFile(null, "unsent.txt", 6, "unsent");
    store.addMessage(chat.id, "user", "look", "done", [sent.id]);
    expect(() => store.addMessage(chat.id, "user", "again", "done", [sent.id])).toThrow("missing");
    expect(store.getMessages(chat.id)).toHaveLength(1);
    store.removeFile(sent.id);
    reopen();
    expect(store.getMessages(chat.id)[0]!.files).toEqual([sent]);
    expect(store.getFileText(sent.id)).toBe("sent");
    expect(store.getFileText(unsent.id)).toBe("");
    store.deleteChat(chat.id);
    expect(store.getFileText(sent.id)).toBe("");
  });

  test("passages are found by any of the question's words, best first", () => {
    const text = Array.from({ length: 60 }, (_, i) =>
      i === 40 ? "Mooring a sailboat costs 42 crowns." : `Line ${i} about the boats in general.`,
    )
      .join("\n\n")
      .replace("Line 5 ", "Costs ");
    const { id } = store.addFile(null, "fees.txt", 1, text);
    expect(store.getFileText(id)).toBe(text);
    const found = store.searchPassages([id], searchWords("What does it cost to moor a sailboat?"));
    expect(found[0]!.text).toContain("42 crowns");
    expect(store.searchPassages(["another"], ["sailboat"])).toEqual([]);
    expect(store.searchPassages([id], searchWords("What is it, and how are you?"))).toEqual([]);
  });
});
