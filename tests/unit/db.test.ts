import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChatStore } from "../../src/main/db";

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
    const { user_version: version } = db.prepare("PRAGMA user_version").get()!;
    db.exec("PRAGMA user_version = 99");
    db.close();
    expect(() => new ChatStore(path)).toThrow("newer version");
    const reset = new DatabaseSync(path);
    reset.exec(`PRAGMA user_version = ${Number(version)}`);
    reset.close();
    store = new ChatStore(path);
  });
});
