import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { extension, MAX_ARTIFACT_BYTES, type StoredArtifact } from "@shared/artifact-pages";
import type { Artifact } from "@shared/types";
import type { ArtifactRow, ChatStore } from "./db";

/** Somewhere artifacts are copied to, so that they have a public link. */
export interface Cloud {
  link(id: string): string;
  upload(id: string, artifact: StoredArtifact): Promise<void>;
  remove(id: string): Promise<void>;
}

const RETRY_UPLOAD_MS = 60_000;

/** A mistake in how a tool was used, worded for the model. */
export class ArtifactError extends Error {}

/**
 * Files the model makes. Each is an ordinary file in the app's data folder, so
 * the file is the only copy of its content, and edits made outside the app
 * count too.
 */
export class Artifacts {
  private syncing: Promise<void> | null = null;
  private syncAgain = false;
  private retry: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(
    private readonly folder: string,
    private readonly store: ChatStore,
    /** Read each time, so that connecting a cloud needs no restart. */
    private readonly getCloud: () => Promise<Cloud | null>,
    private readonly events: { onChange: () => void; log: (line: string) => void },
  ) {}

  path({ id, name }: Pick<ArtifactRow, "id" | "name">): string {
    return join(this.folder, id, name);
  }

  async list(chatId: string, localLink: (id: string) => string): Promise<Artifact[]> {
    const cloud = await this.getCloud();
    return this.store.listArtifacts(chatId).map((row) => ({
      id: row.id,
      name: row.name,
      url: localLink(row.id),
      publicUrl: cloud && row.uploadedVersion ? cloud.link(row.id) : null,
    }));
  }

  /** Returns null if it was deleted, here or in Finder. */
  async read(id: string): Promise<StoredArtifact | null> {
    const row = this.store.getArtifact(id);
    if (!row || row.deleted) return null;
    try {
      const path = this.path(row);
      const { mtimeMs } = await stat(path);
      return { name: row.name, content: await readFile(path, "utf8"), version: String(mtimeMs) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /** Make a file in a chat, or replace all of it. */
  async write(chatId: string, name: string, content: string): Promise<ArtifactRow> {
    checkSize(content);
    const row =
      this.store.findArtifact(chatId, cleanName(name)) ??
      this.store.addArtifact(randomUUID(), chatId, cleanName(name));
    const path = this.path(row);
    await mkdir(join(this.folder, row.id), { recursive: true });
    // Never leaves half a file behind.
    await writeFile(`${path}.new`, content);
    await rename(`${path}.new`, path);
    this.events.onChange();
    void this.sync();
    return row;
  }

  /** Is there a file of this name in the chat? */
  async has(chatId: string, name: string): Promise<boolean> {
    const row = this.store.findArtifact(chatId, cleanName(name));
    return row !== null && (await this.read(row.id)) !== null;
  }

  /** Put a text where commands can use it, without making it an artifact. */
  async place(folder: string, name: string, content: string): Promise<string> {
    checkSize(content);
    await mkdir(folder, { recursive: true });
    await writePlainFile(join(folder, cleanName(name)), content);
    return cleanName(name);
  }

  async readByName(chatId: string, name: string): Promise<{ row: ArtifactRow; content: string }> {
    const row = this.store.findArtifact(chatId, cleanName(name));
    const artifact = row && (await this.read(row.id));
    if (!artifact) {
      const names = this.store.listArtifacts(chatId).map((other) => other.name);
      throw new ArtifactError(
        `There is no file named ${name}. ` +
          (names.length
            ? `The files in this chat are: ${names.join(", ")}.`
            : "There are none yet."),
      );
    }
    return { row, content: artifact.content };
  }

  async edit(chatId: string, name: string, oldText: string, newText: string): Promise<ArtifactRow> {
    const { row, content } = await this.readByName(chatId, name);
    const count = oldText ? content.split(oldText).length - 1 : 0;
    if (count === 0) {
      throw new ArtifactError(
        `old_text was not found in ${row.name}. It has to match exactly, so use read_file first.`,
      );
    }
    if (count > 1) {
      throw new ArtifactError(
        `old_text appears ${count} times in ${row.name}. Include more of the text around it.`,
      );
    }
    // A function, because "$&" in a plain replacement has a special meaning.
    return this.write(
      chatId,
      row.name,
      content.replace(oldText, () => newText),
    );
  }

  /** Put a chat's files where its commands can use them. */
  async copyTo(chatId: string, folder: string): Promise<void> {
    for (const row of this.store.listArtifacts(chatId)) {
      const artifact = await this.read(row.id);
      if (!artifact) continue;
      const path = join(folder, row.name);
      if ((await readPlainFile(path)) === artifact.content) continue;
      await writePlainFile(path, artifact.content);
    }
  }

  /** Keep what a command changed in the files it was given. */
  async takeFrom(chatId: string, folder: string): Promise<void> {
    for (const row of this.store.listArtifacts(chatId)) {
      const content = await readPlainFile(join(folder, row.name));
      if (content === null || content === (await this.read(row.id))?.content) continue;
      await this.write(chatId, row.name, content);
    }
  }

  /**
   * Bring the cloud up to date, and finish deleting artifacts whose chat is
   * gone. What fails is tried again later, also after a restart.
   */
  sync(): Promise<void> {
    if (this.syncing) {
      this.syncAgain = true;
      return this.syncing;
    }
    this.syncing = this.runSync().finally(() => (this.syncing = null));
    return this.syncing;
  }

  private async runSync(): Promise<void> {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    do {
      this.syncAgain = false;
      let failed = false;
      const cloud = await this.getCloud();
      for (const row of this.closed ? [] : this.store.listAllArtifacts()) {
        try {
          if (row.deleted) await this.finishDeleting(row, cloud);
          else if (cloud) await this.uploadChanges(row, cloud);
        } catch (error) {
          failed = true;
          this.events.log(`[artifacts] ${row.id}: ${String(error)}`);
        }
        if (this.closed) return;
      }
      if (failed) this.retry ??= setTimeout(() => void this.sync(), RETRY_UPLOAD_MS);
    } while (this.syncAgain);
  }

  private async finishDeleting(row: ArtifactRow, cloud: Cloud | null): Promise<void> {
    await rm(join(this.folder, row.id), { recursive: true, force: true });
    if (row.uploadedVersion !== null) {
      // The public copy still has to go, so remember it until that is possible.
      if (!cloud) return;
      await cloud.remove(row.id);
    }
    if (!this.closed) this.store.forgetArtifact(row.id);
  }

  private async uploadChanges(row: ArtifactRow, cloud: Cloud): Promise<void> {
    const artifact = await this.read(row.id);
    if (!artifact || artifact.version === row.uploadedVersion) return;
    // Noted first: if the app quits during the upload, a copy may exist.
    if (row.uploadedVersion === null) this.store.setUploaded(row.id, "");
    await cloud.upload(row.id, artifact);
    if (this.closed) return;
    this.store.setUploaded(row.id, artifact.version);
    this.events.onChange();
  }

  close(): void {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
  }
}

/**
 * Null if it is not a file of text that belongs there. A command could make a
 * link to something private, which could then end up at a public address.
 */
async function readPlainFile(path: string): Promise<string | null> {
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile() || info.nlink > 1 || info.size > MAX_ARTIFACT_BYTES) return null;
  const bytes = await readFile(path);
  return bytes.includes(0) ? null : bytes.toString("utf8");
}

/** A command may have put a link there, which must not be written through. */
async function writePlainFile(path: string, content: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
  await writeFile(path, content, { flag: "wx" });
}

function checkSize(content: string): void {
  if (Buffer.byteLength(content) > MAX_ARTIFACT_BYTES) {
    throw new ArtifactError("The file is too large. The limit is 1 MB.");
  }
}

/** Keep a name from the model inside its folder and usable in Finder. */
export function cleanName(name: string): string {
  const cleaned = name
    .replace(/^.*[/\\]/, "")
    .replace(/[^\p{L}\p{N} ._()-]/gu, "")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(-100);
  if (!cleaned) throw new ArtifactError("The file needs a name, such as notes.md.");
  return extension(cleaned) ? cleaned : `${cleaned}.md`;
}
