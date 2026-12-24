import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Chat, Message, SearchResult, ToolStep } from "@shared/types";

/**
 * Each entry upgrades the database by one version. Never edit an entry that
 * has shipped; add a new one instead.
 */
const MIGRATIONS = [
  `
  CREATE TABLE chats (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    title_is_custom INTEGER NOT NULL DEFAULT 0,
    draft TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE messages (
    rowid INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL DEFAULT '',
    thinking TEXT NOT NULL DEFAULT '',
    thinking_ms INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error TEXT,
    trimmed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (chat_id, position)
  ) STRICT;

  CREATE VIRTUAL TABLE messages_fts USING fts5 (
    content, content='messages', content_rowid='rowid'
  );
  CREATE TRIGGER messages_added AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts (rowid, content) VALUES (new.rowid, new.content);
  END;
  CREATE TRIGGER messages_removed AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts (messages_fts, rowid, content)
      VALUES ('delete', old.rowid, old.content);
  END;
  CREATE TRIGGER messages_edited AFTER UPDATE OF content ON messages BEGIN
    INSERT INTO messages_fts (messages_fts, rowid, content)
      VALUES ('delete', old.rowid, old.content);
    INSERT INTO messages_fts (rowid, content) VALUES (new.rowid, new.content);
  END;
  `,
  `
  ALTER TABLE messages ADD COLUMN steps TEXT NOT NULL DEFAULT '[]';

  -- Has no foreign key, because an artifact outlives its chat for as long as it
  -- takes to delete its file and its public copy.
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    created_at INTEGER NOT NULL,
    uploaded_version TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    UNIQUE (chat_id, name)
  ) STRICT;
  CREATE TRIGGER chat_artifacts_removed AFTER DELETE ON chats BEGIN
    UPDATE artifacts SET deleted = 1 WHERE chat_id = old.id;
  END;
  `,
];

export interface ArtifactRow {
  id: string;
  name: string;
  /** The version in the cloud, "" if an upload was only started, or null. */
  uploadedVersion: string | null;
  /** Its chat is gone, and its file and public copy have to go too. */
  deleted: boolean;
}

type Row = Record<string, string | number | null>;

function toChat(row: Row): Chat {
  return {
    id: row.id as string,
    title: row.title as string,
    draft: row.draft as string,
    createdAt: row.created_at as number,
    updatedAt: row.updated_at as number,
    busy: row.busy === 1,
  };
}

function toMessage(row: Row): Message {
  return {
    id: row.id as string,
    chatId: row.chat_id as string,
    role: row.role as Message["role"],
    content: row.content as string,
    thinking: row.thinking as string,
    thinkingMs: row.thinking_ms as number,
    steps: JSON.parse(row.steps as string) as ToolStep[],
    status: row.status as Message["status"],
    error: row.error as string | null,
    trimmed: row.trimmed === 1,
    createdAt: row.created_at as number,
  };
}

function toArtifact(row: Row): ArtifactRow {
  return {
    id: row.id as string,
    name: row.name as string,
    uploadedVersion: row.uploaded_version as string | null,
    deleted: row.deleted === 1,
  };
}

const SELECT_CHAT = `
  SELECT chats.*, EXISTS (
    SELECT 1 FROM messages
    WHERE chat_id = chats.id AND status IN ('waiting', 'streaming')
  ) AS busy
  FROM chats`;

export class ChatStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    const isNew = path === ":memory:" || !existsSync(path);
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.migrate(path, isNew);
    // Nothing can still be running if the app has only just opened.
    this.db.exec("UPDATE messages SET status = 'stopped' WHERE status IN ('waiting', 'streaming')");
  }

  private migrate(path: string, isNew: boolean): void {
    const row = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    const version = row.user_version;
    if (version > MIGRATIONS.length) {
      throw new Error("These chats were saved by a newer version of the app.");
    }
    if (version === MIGRATIONS.length) return;
    if (!isNew && version > 0) {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      copyFileSync(path, `${path}.v${version}.backup`);
    }
    for (let next = version; next < MIGRATIONS.length; next++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[next]!);
        this.db.exec(`PRAGMA user_version = ${next + 1}`);
      });
    }
  }

  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  listChats(): Chat[] {
    const rows = this.db.prepare(`${SELECT_CHAT} ORDER BY updated_at DESC`).all();
    return (rows as Row[]).map(toChat);
  }

  getChat(chatId: string): Chat | null {
    const row = this.db.prepare(`${SELECT_CHAT} WHERE id = ?`).get(chatId);
    return row ? toChat(row as Row) : null;
  }

  createChat(title: string): Chat {
    const id = randomUUID();
    const now = Date.now();
    this.db
      .prepare("INSERT INTO chats (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run(id, title, now, now);
    return this.getChat(id)!;
  }

  /** Rename a chat because the user asked to. */
  renameChat(chatId: string, title: string): void {
    this.db
      .prepare("UPDATE chats SET title = ?, title_is_custom = 1 WHERE id = ?")
      .run(title, chatId);
  }

  /** Apply a suggested title, unless the user has already chosen one. */
  suggestTitle(chatId: string, title: string): void {
    this.db
      .prepare("UPDATE chats SET title = ? WHERE id = ? AND title_is_custom = 0")
      .run(title, chatId);
  }

  deleteChat(chatId: string): void {
    this.db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
  }

  saveDraft(chatId: string, text: string): void {
    this.db.prepare("UPDATE chats SET draft = ? WHERE id = ?").run(text, chatId);
  }

  getMessages(chatId: string): Message[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY position")
      .all(chatId);
    return (rows as Row[]).map(toMessage);
  }

  getMessage(messageId: string): Message | null {
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
    return row ? toMessage(row as Row) : null;
  }

  addMessage(
    chatId: string,
    role: Message["role"],
    content: string,
    status: Message["status"],
  ): Message {
    const id = randomUUID();
    const now = Date.now();
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO messages (id, chat_id, position, role, content, status, created_at)
           SELECT ?, ?, COALESCE(MAX(position), 0) + 1, ?, ?, ?, ?
           FROM messages WHERE chat_id = ?`,
        )
        .run(id, chatId, role, content, status, now, chatId);
      this.db.prepare("UPDATE chats SET updated_at = ? WHERE id = ?").run(now, chatId);
    });
    return this.getMessage(id)!;
  }

  saveMessage(message: Message): void {
    this.db
      .prepare(
        `UPDATE messages SET content = ?, thinking = ?, thinking_ms = ?, steps = ?,
           status = ?, error = ?, trimmed = ? WHERE id = ?`,
      )
      .run(
        message.content,
        message.thinking,
        Math.round(message.thinkingMs),
        JSON.stringify(message.steps),
        message.status,
        message.error,
        message.trimmed ? 1 : 0,
        message.id,
      );
  }

  deleteMessage(messageId: string): void {
    this.db.prepare("DELETE FROM messages WHERE id = ?").run(messageId);
  }

  addArtifact(id: string, chatId: string, name: string): ArtifactRow {
    this.db
      .prepare("INSERT INTO artifacts (id, chat_id, name, created_at) VALUES (?, ?, ?, ?)")
      .run(id, chatId, name, Date.now());
    return this.getArtifact(id)!;
  }

  getArtifact(id: string): ArtifactRow | null {
    const row = this.db.prepare("SELECT * FROM artifacts WHERE id = ?").get(id);
    return row ? toArtifact(row as Row) : null;
  }

  findArtifact(chatId: string, name: string): ArtifactRow | null {
    const row = this.db
      .prepare("SELECT * FROM artifacts WHERE chat_id = ? AND name = ?")
      .get(chatId, name);
    return row ? toArtifact(row as Row) : null;
  }

  /** The artifacts of one chat, oldest first. */
  listArtifacts(chatId: string): ArtifactRow[] {
    const rows = this.db
      .prepare("SELECT * FROM artifacts WHERE chat_id = ? AND deleted = 0 ORDER BY rowid")
      .all(chatId);
    return (rows as Row[]).map(toArtifact);
  }

  /** Every artifact, including those that still have to be deleted. */
  listAllArtifacts(): ArtifactRow[] {
    return (this.db.prepare("SELECT * FROM artifacts").all() as Row[]).map(toArtifact);
  }

  setUploaded(id: string, version: string): void {
    this.db.prepare("UPDATE artifacts SET uploaded_version = ? WHERE id = ?").run(version, id);
  }

  forgetArtifact(id: string): void {
    this.db.prepare("DELETE FROM artifacts WHERE id = ?").run(id);
  }

  /** Find chats by title or by the text of their messages, newest first. */
  search(text: string): SearchResult[] {
    const words = text.match(/[\p{L}\p{N}]+/gu);
    if (!words) return [];
    // Quoted so that words like "NOT" are searched for, not obeyed.
    const query = words.map((word) => `"${word}"*`).join(" ");
    const snippets = new Map<string, string>();
    const matches = this.db
      .prepare(
        `SELECT chat_id, snippet(messages_fts, 0, '', '', '…', 12) AS snippet
         FROM messages_fts JOIN messages ON messages.rowid = messages_fts.rowid
         WHERE messages_fts MATCH ? ORDER BY messages.created_at DESC LIMIT 200`,
      )
      .all(query) as Row[];
    for (const match of matches) {
      const chatId = match.chat_id as string;
      if (!snippets.has(chatId)) snippets.set(chatId, match.snippet as string);
    }
    const wanted = words.map((word) => word.toLowerCase());
    return this.listChats().flatMap((chat) => {
      const title = chat.title.toLowerCase();
      if (wanted.every((word) => title.includes(word))) return [{ chat, snippet: "" }];
      const snippet = snippets.get(chat.id);
      return snippet === undefined ? [] : [{ chat, snippet }];
    });
  }
}
