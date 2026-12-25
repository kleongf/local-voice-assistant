import { createHash } from "node:crypto";
import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { FileChange } from "@shared/types";
import { ProjectError } from "./files";

/** Large folders that a program can make again, and Git's own history. */
const SKIPPED = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".cache",
]);
const MAX_FILES = 20_000;
const MAX_BYTES = 1_000_000_000;
/** Older answers can no longer be undone. */
const KEPT = 20;

interface SavedChange extends FileChange {
  /** What the answer left there. Null if it deleted the file. */
  after: string | null;
}

interface Saved {
  folder: string;
  changes: SavedChange[];
}

/**
 * A copy of a project's files from before an answer changed them. On a Mac's
 * disk a copy takes no room until one of the two is changed.
 *
 * Only what changes between before() and after() counts as the answer's work,
 * so that undoing it leaves the user's own edits alone.
 */
export class RestorePoint {
  private known = new Map<string, string>();
  private readonly changed = new Map<string, SavedChange>();

  constructor(
    private readonly folder: string,
    /** Where the copies go. */
    private readonly place: string,
  ) {}

  get changes(): FileChange[] {
    return [...this.changed.values()]
      .map(({ path, kind }) => ({ path, kind }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Call this before anything that may change files. */
  async before(): Promise<void> {
    const now = await scan(this.folder);
    for (const [path, stamp] of now) {
      if (this.changed.has(path) || this.known.get(path) === stamp) continue;
      await copy(join(this.folder, path), join(this.place, "files", path));
    }
    for (const path of this.known.keys()) {
      if (!now.has(path) && !this.changed.has(path)) {
        await fs.rm(join(this.place, "files", path), { force: true });
      }
    }
    this.known = now;
  }

  /** Call this after it, also when it failed. */
  async after(): Promise<void> {
    const now = await scan(this.folder);
    for (const path of new Set([...this.known.keys(), ...now.keys()])) {
      if (this.known.get(path) === now.get(path)) continue;
      const [old, after] = await Promise.all([
        hash(join(this.place, "files", path)),
        hash(join(this.folder, path)),
      ]);
      if (old === after) this.changed.delete(path);
      else {
        const kind = old === null ? "added" : after === null ? "deleted" : "changed";
        this.changed.set(path, { path, kind, after });
      }
    }
    this.known = now;
    const saved: Saved = { folder: this.folder, changes: [...this.changed.values()] };
    await fs.mkdir(this.place, { recursive: true });
    await fs.writeFile(join(this.place, "changes.json"), JSON.stringify(saved));
  }
}

/** The restore points of all answers. */
export class RestorePoints {
  constructor(private readonly root: string) {}

  private place = (messageId: string) => join(this.root, messageId);

  async start(messageId: string, folder: string): Promise<RestorePoint> {
    await fs.mkdir(this.root, { recursive: true });
    const old = await Promise.all(
      (await fs.readdir(this.root)).map(async (name) => {
        const place = join(this.root, name);
        return { place, time: (await fs.stat(place)).mtimeMs };
      }),
    );
    old.sort((a, b) => b.time - a.time);
    for (const { place } of old.slice(KEPT - 1)) await fs.rm(place, { recursive: true });
    return new RestorePoint(folder, this.place(messageId));
  }

  async forget(messageId: string): Promise<void> {
    await fs.rm(this.place(messageId), { recursive: true, force: true });
  }

  /** Put every file back, or none if one of them has changed since. */
  async undo(messageId: string): Promise<void> {
    const place = this.place(messageId);
    let saved: Saved;
    try {
      saved = JSON.parse(await fs.readFile(join(place, "changes.json"), "utf8")) as Saved;
    } catch {
      throw new ProjectError("This answer is too old to undo.");
    }
    const { folder, changes } = saved;
    const newer: string[] = [];
    for (const { path, after } of changes) {
      if (!(await isInside(folder, path)) || (await hash(join(folder, path))) !== after) {
        newer.push(path);
      }
    }
    if (newer.length > 0) {
      const names = newer.slice(0, 3).join(", ") + (newer.length > 3 ? ", and more" : "");
      throw new ProjectError(`Nothing was undone, because this has changed since: ${names}.`);
    }
    for (const { path, kind } of changes) {
      const target = join(folder, path);
      if (kind === "added") {
        await fs.rm(target);
        await removeEmpty(dirname(target), folder);
      } else {
        await copy(join(place, "files", path), target);
      }
    }
    await this.forget(messageId);
  }
}

/**
 * Every file in the folder, with a stamp that differs once it was written again,
 * even if its size and date are the same.
 */
async function scan(folder: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  let bytes = 0;
  const visit = async (inside: string): Promise<void> => {
    for (const item of await fs.readdir(inside, { withFileTypes: true })) {
      if (SKIPPED.has(item.name)) continue;
      const path = join(inside, item.name);
      if (item.isDirectory()) {
        await visit(path);
      } else if (item.isFile() || item.isSymbolicLink()) {
        const info = await fs.lstat(path).catch(() => null);
        if (!info) continue;
        bytes += info.size;
        if (found.size >= MAX_FILES || bytes > MAX_BYTES) {
          throw new ProjectError("The project folder is too large to keep a copy of.");
        }
        const stamp = `${info.size} ${info.mtimeMs} ${info.ctimeMs} ${info.ino}`;
        found.set(relative(folder, path), stamp);
      }
    }
  };
  await visit(folder);
  return found;
}

/** Null if there is no file. */
async function hash(path: string): Promise<string | null> {
  try {
    const info = await fs.lstat(path);
    if (info.isSymbolicLink()) return `link ${await fs.readlink(path)}`;
    const content = await fs.readFile(path);
    return `${info.mode & 0o777} ${createHash("sha256").update(content).digest("hex")}`;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code!)) return null;
    throw error;
  }
}

async function copy(from: string, to: string): Promise<void> {
  await fs.mkdir(dirname(to), { recursive: true });
  await fs.rm(to, { force: true });
  const info = await fs.lstat(from);
  if (info.isSymbolicLink()) await fs.symlink(await fs.readlink(from), to);
  else await fs.copyFile(from, to, constants.COPYFILE_FICLONE);
}

/** False if a folder on the way has become a link that leads elsewhere. */
async function isInside(folder: string, path: string): Promise<boolean> {
  let parent = dirname(join(folder, path));
  while (parent !== folder) {
    const info = await fs.lstat(parent).catch(() => null);
    if (info && !info.isDirectory()) return false;
    parent = dirname(parent);
  }
  return true;
}

async function removeEmpty(from: string, folder: string): Promise<void> {
  for (let parent = from; parent !== folder; parent = dirname(parent)) {
    try {
      await fs.rmdir(parent);
    } catch {
      return;
    }
  }
}
