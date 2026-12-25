import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type {
  Chat,
  DayUsage,
  FileInfo,
  Message,
  ProjectChanges,
  SearchResult,
  ToolStep,
  Work,
  WorkMode,
  Workspace,
} from "@shared/types";
import { FIRST_WORK } from "@shared/types";
import { dayOf } from "@shared/days";
import { estimateTokens, type HistoryMessage } from "./llm";
import { splitIntoPassages } from "./passages";
import type { Said } from "./quotes";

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
  // Workspaces, archived chats, and files. Only the text of a file is kept, cut
  // into passages that can be searched. A file belongs to a workspace, or to a
  // message, or to nothing yet while its message is still being written.
  `
  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    instructions TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  ) STRICT;

  ALTER TABLE chats ADD COLUMN workspace_id TEXT REFERENCES workspaces (id) ON DELETE SET NULL;
  ALTER TABLE chats ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX chats_by_workspace ON chats (workspace_id);

  -- What the model was given along with a question.
  ALTER TABLE messages ADD COLUMN context TEXT NOT NULL DEFAULT '';
  ALTER TABLE messages ADD COLUMN sources TEXT NOT NULL DEFAULT '[]';

  CREATE TABLE files (
    rowid INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    tokens INTEGER NOT NULL,
    workspace_id TEXT REFERENCES workspaces (id) ON DELETE CASCADE,
    message_id TEXT REFERENCES messages (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX files_by_workspace ON files (workspace_id);
  CREATE INDEX files_by_message ON files (message_id);

  CREATE TABLE passages (
    rowid INTEGER PRIMARY KEY,
    file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    text TEXT NOT NULL,
    UNIQUE (file_id, position)
  ) STRICT;
  CREATE VIRTUAL TABLE passages_fts USING fts5 (
    text, content='passages', content_rowid='rowid', tokenize='porter unicode61'
  );
  CREATE TRIGGER passages_added AFTER INSERT ON passages BEGIN
    INSERT INTO passages_fts (rowid, text) VALUES (new.rowid, new.text);
  END;
  CREATE TRIGGER passages_removed AFTER DELETE ON passages BEGIN
    INSERT INTO passages_fts (passages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
  END;
  `,
  // Files the model makes, and what it did with its tools.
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
  // Summaries of long chats, and what was done each day. The summary stands for
  // every message up to the position in summary_through.
  `
  ALTER TABLE chats ADD COLUMN summary TEXT NOT NULL DEFAULT '';
  ALTER TABLE chats ADD COLUMN summary_through INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE chats ADD COLUMN summary_partial INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE usage (
    day TEXT PRIMARY KEY,
    messages INTEGER NOT NULL DEFAULT 0,
    read INTEGER NOT NULL DEFAULT 0,
    written INTEGER NOT NULL DEFAULT 0,
    speech_seconds REAL NOT NULL DEFAULT 0
  ) STRICT;
  INSERT INTO usage (day, messages)
    SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*)
    FROM messages WHERE role = 'user' GROUP BY day;
  `,
  // Project folders, how a chat works on one, and what an answer changed there.
  `
  ALTER TABLE workspaces ADD COLUMN folder TEXT;
  ALTER TABLE chats ADD COLUMN mode TEXT NOT NULL DEFAULT 'build';
  ALTER TABLE chats ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE messages ADD COLUMN changes TEXT;
  `,
  // Commands that a project always allows, as JSON.
  `
  ALTER TABLE workspaces ADD COLUMN allowed TEXT NOT NULL DEFAULT '[]';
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

/** What the model gets in place of a chat's older messages. */
export interface Summary {
  text: string;
  /** The position of the last message it stands for. */
  through: number;
  /** The model did not get to see the oldest messages when writing it. */
  partial: boolean;
}

export interface SavedMessage extends HistoryMessage {
  id: string;
  position: number;
  /** About how many tokens of its content are from files. */
  fromFiles: number;
}

/** A piece of a file's text. */
export interface Passage {
  id: number;
  fileId: string;
  position: number;
  text: string;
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
    workspaceId: row.workspace_id as string | null,
    archived: row.archived === 1,
    work: { mode: row.mode as WorkMode, auto: row.auto === 1 },
    asking: false,
  };
}

function toFile(row: Row): FileInfo {
  return {
    id: row.id as string,
    name: row.name as string,
    size: row.size as number,
    tokens: row.tokens as number,
  };
}

function toPassage(row: Row): Passage {
  return {
    id: row.rowid as number,
    fileId: row.file_id as string,
    position: row.position as number,
    text: row.text as string,
  };
}

function toMessage(row: Row, files: FileInfo[]): Message {
  return {
    id: row.id as string,
    chatId: row.chat_id as string,
    role: row.role as Message["role"],
    content: row.content as string,
    files,
    sources: JSON.parse(row.sources as string) as Message["sources"],
    thinking: row.thinking as string,
    thinkingMs: row.thinking_ms as number,
    steps: JSON.parse(row.steps as string) as ToolStep[],
    changes: JSON.parse((row.changes as string | null) ?? "null") as ProjectChanges | null,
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
    // These were attached to a message that was never sent.
    this.db.exec("DELETE FROM files WHERE workspace_id IS NULL AND message_id IS NULL");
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

  createChat(title: string, workspaceId: string | null = null, work = FIRST_WORK): Chat {
    const id = randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO chats (id, title, workspace_id, mode, auto, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, title, workspaceId, work.mode, work.auto ? 1 : 0, now, now);
    return this.getChat(id)!;
  }

  setWork(chatId: string, { mode, auto }: Work): void {
    this.db
      .prepare("UPDATE chats SET mode = ?, auto = ? WHERE id = ?")
      .run(mode, auto ? 1 : 0, chatId);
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

  archiveChat(chatId: string, archived: boolean): void {
    this.db.prepare("UPDATE chats SET archived = ? WHERE id = ?").run(archived ? 1 : 0, chatId);
  }

  moveChat(chatId: string, workspaceId: string | null): void {
    this.db.prepare("UPDATE chats SET workspace_id = ? WHERE id = ?").run(workspaceId, chatId);
  }

  listWorkspaces(): Workspace[] {
    const rows = this.db.prepare("SELECT * FROM workspaces ORDER BY name COLLATE NOCASE").all();
    return (rows as Row[]).map((row) => this.toWorkspace(row));
  }

  getWorkspace(id: string): Workspace | null {
    const row = this.db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id);
    return row ? this.toWorkspace(row as Row) : null;
  }

  private toWorkspace(row: Row): Workspace {
    const files = this.db
      .prepare("SELECT * FROM files WHERE workspace_id = ? ORDER BY rowid")
      .all(row.id!);
    return {
      id: row.id as string,
      name: row.name as string,
      instructions: row.instructions as string,
      files: (files as Row[]).map(toFile),
      folder: row.folder as string | null,
      allowed: JSON.parse(row.allowed as string) as string[],
      createdAt: row.created_at as number,
    };
  }

  createWorkspace(name: string): Workspace {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)")
      .run(id, name, Date.now());
    return this.getWorkspace(id)!;
  }

  updateWorkspace(id: string, changes: { name?: string; instructions?: string }): void {
    this.db
      .prepare(
        `UPDATE workspaces SET name = COALESCE(?, name),
           instructions = COALESCE(?, instructions) WHERE id = ?`,
      )
      .run(changes.name ?? null, changes.instructions ?? null, id);
  }

  /** What was allowed in one project says nothing about another. */
  setFolder(id: string, folder: string | null): void {
    this.db
      .prepare(
        `UPDATE workspaces SET folder = ?1,
           allowed = CASE WHEN folder IS ?1 THEN allowed ELSE '[]' END WHERE id = ?2`,
      )
      .run(folder, id);
  }

  setAllowed(id: string, commands: string[]): void {
    this.db
      .prepare("UPDATE workspaces SET allowed = ? WHERE id = ?")
      .run(JSON.stringify(commands), id);
  }

  /** Deletes its instructions and files too. Its chats stay, outside it. */
  deleteWorkspace(id: string): void {
    this.db.prepare("DELETE FROM workspaces WHERE id = ?").run(id);
  }

  addFile(workspaceId: string | null, name: string, size: number, text: string): FileInfo {
    const file = { id: randomUUID(), name, size, tokens: estimateTokens(text) };
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO files (id, name, size, tokens, workspace_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(file.id, name, size, file.tokens, workspaceId, Date.now());
      const insert = this.db.prepare(
        "INSERT INTO passages (file_id, position, text) VALUES (?, ?, ?)",
      );
      splitIntoPassages(text).forEach((passage, index) => insert.run(file.id, index, passage));
    });
    return file;
  }

  /** A file that was sent with a message is part of the chat, and stays. */
  removeFile(id: string): void {
    this.db.prepare("DELETE FROM files WHERE id = ? AND message_id IS NULL").run(id);
  }

  getFileText(id: string): string {
    return this.getPassages(id)
      .map(({ text }) => text)
      .join("");
  }

  /** The first passages of a file, or all of them. */
  getPassages(fileId: string, count = -1): Passage[] {
    const rows = this.db
      .prepare("SELECT * FROM passages WHERE file_id = ? ORDER BY position LIMIT ?")
      .all(fileId, count);
    return (rows as Row[]).map(toPassage);
  }

  /** The passages that fit these words best, best first. */
  searchPassages(fileIds: string[], words: string[]): Passage[] {
    if (!fileIds.length || !words.length) return [];
    const rows = this.db
      .prepare(
        `SELECT passages.*, bm25(passages_fts) AS score
         FROM passages_fts JOIN passages ON passages.rowid = passages_fts.rowid
         WHERE passages_fts MATCH ? AND file_id IN (SELECT value FROM json_each(?))
         ORDER BY score LIMIT 20`,
      )
      .all(words.map((word) => `"${word}"`).join(" OR "), JSON.stringify(fileIds)) as Row[];
    // Lower is better. Much weaker matches only share a common word, and
    // reading them would slow the answer down for nothing.
    const best = rows[0]?.score as number;
    return rows.filter(({ score }) => (score as number) <= best * 0.35).map(toPassage);
  }

  saveDraft(chatId: string, text: string): void {
    this.db.prepare("UPDATE chats SET draft = ? WHERE id = ?").run(text, chatId);
  }

  getMessages(chatId: string): Message[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY position")
      .all(chatId);
    const files = this.db
      .prepare(
        `SELECT files.* FROM files JOIN messages ON messages.id = files.message_id
         WHERE chat_id = ? ORDER BY files.rowid`,
      )
      .all(chatId) as Row[];
    return (rows as Row[]).map((row) =>
      toMessage(row, files.filter((file) => file.message_id === row.id).map(toFile)),
    );
  }

  getMessage(messageId: string): Message | null {
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
    if (!row) return null;
    const files = this.db
      .prepare("SELECT * FROM files WHERE message_id = ? ORDER BY rowid")
      .all(messageId);
    return toMessage(row as Row, (files as Row[]).map(toFile));
  }

  /** Everything the user wrote in a chat, without files. */
  getSaid(chatId: string): Said[] {
    const rows = this.db
      .prepare(
        "SELECT position, content FROM messages WHERE chat_id = ? AND role = 'user' ORDER BY position",
      )
      .all(chatId);
    return (rows as Row[]).map((row) => ({
      position: row.position as number,
      content: row.content as string,
    }));
  }

  getSummary(chatId: string): Summary | null {
    const row = this.db
      .prepare("SELECT summary, summary_through, summary_partial FROM chats WHERE id = ?")
      .get(chatId) as Row | undefined;
    if (!row?.summary) return null;
    return {
      text: row.summary as string,
      through: row.summary_through as number,
      partial: row.summary_partial === 1,
    };
  }

  saveSummary(chatId: string, { text, through, partial }: Summary): void {
    this.db
      .prepare(
        "UPDATE chats SET summary = ?, summary_through = ?, summary_partial = ? WHERE id = ?",
      )
      .run(text, through, partial ? 1 : 0, chatId);
  }

  /** Add to what was done today. */
  addUsage(done: Partial<Omit<DayUsage, "day">>): void {
    this.db
      .prepare(
        `INSERT INTO usage (day, messages, read, written, speech_seconds) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (day) DO UPDATE SET
           messages = messages + excluded.messages,
           read = read + excluded.read,
           written = written + excluded.written,
           speech_seconds = speech_seconds + excluded.speech_seconds`,
      )
      .run(
        dayOf(new Date()),
        done.messages ?? 0,
        done.read ?? 0,
        done.written ?? 0,
        done.speechSeconds ?? 0,
      );
  }

  listUsage(): DayUsage[] {
    return (this.db.prepare("SELECT * FROM usage ORDER BY day").all() as Row[]).map((row) => ({
      day: row.day as string,
      messages: row.messages as number,
      read: row.read as number,
      written: row.written as number,
      speechSeconds: row.speech_seconds as number,
    }));
  }

  /**
   * What the model gets to see of a chat: each message, after its files. Those
   * that the summary stands for are left out.
   */
  getHistory(chatId: string): SavedMessage[] {
    const rows = this.db
      .prepare(
        `SELECT id, position, role, steps, context,
           CASE context WHEN '' THEN content ELSE context || char(10, 10) || content END AS content
         FROM messages WHERE chat_id = ?1
           AND position > (SELECT summary_through FROM chats WHERE id = ?1)
         ORDER BY position`,
      )
      .all(chatId) as Row[];
    return rows.map(({ id, position, role, content, steps, context }) => ({
      id: id as string,
      position: position as number,
      fromFiles: context ? estimateTokens(context as string) : 0,
      role: role as Message["role"],
      content: content as string,
      steps: JSON.parse(steps as string) as ToolStep[],
    }));
  }

  saveContext(messageId: string, context: string): void {
    this.db.prepare("UPDATE messages SET context = ? WHERE id = ?").run(context, messageId);
  }

  addMessage(
    chatId: string,
    role: Message["role"],
    content: string,
    status: Message["status"],
    fileIds: string[] = [],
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
      const attach = this.db.prepare(
        "UPDATE files SET message_id = ? WHERE id = ? AND message_id IS NULL AND workspace_id IS NULL",
      );
      for (const fileId of fileIds) {
        if (!attach.run(id, fileId).changes) throw new Error("An attached file is missing.");
      }
      // Writing in an archived chat brings it back.
      this.db
        .prepare("UPDATE chats SET updated_at = ?, archived = 0 WHERE id = ?")
        .run(now, chatId);
    });
    return this.getMessage(id)!;
  }

  saveMessage(message: Message): void {
    this.db
      .prepare(
        `UPDATE messages SET content = ?, thinking = ?, thinking_ms = ?, steps = ?,
           status = ?, error = ?, trimmed = ?, sources = ?, changes = ? WHERE id = ?`,
      )
      .run(
        message.content,
        message.thinking,
        Math.round(message.thinkingMs),
        JSON.stringify(message.steps),
        message.status,
        message.error,
        message.trimmed ? 1 : 0,
        JSON.stringify(message.sources),
        message.changes && JSON.stringify(message.changes),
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
