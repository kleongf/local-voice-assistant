import { spawn } from "node:child_process";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** A mistake in how a tool was used, worded for the model. */
export class ProjectError extends Error {}

/** About 1,000 tokens, which this Mac reads in six seconds. */
export const MAX_RESULT_LENGTH = 4_000;
const MAX_LINE_LENGTH = 300;
const MAX_FILE_BYTES = 1_000_000;
const SECRET =
  /^(\.env(\..+)?|\.netrc|\.npmrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|.+\.(pem|key|p12|pfx|keychain))$/i;
/** For search, which has to leave them out itself. */
const SECRET_GLOBS = [".env", ".env.*", ".netrc", ".npmrc", ".pypirc", "id_rsa", "id_dsa"]
  .concat(["id_ecdsa", "id_ed25519", "*.pem", "*.key", "*.p12", "*.pfx", "*.keychain", ".git"])
  .flatMap((glob) => ["--iglob", `!${glob}`]);

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

/** The files of one project, as the model may use them. */
export class ProjectFiles {
  /** What each file held when the model last saw it. */
  private readonly seen = new Map<string, string>();

  private constructor(
    /** With no links in it, so that paths can be compared. */
    readonly folder: string,
    private readonly ripgrep: string,
  ) {}

  static async open(folder: string, ripgrep: string): Promise<ProjectFiles> {
    return new ProjectFiles(await realpath(folder), ripgrep);
  }

  /** Find a path in the project. Links that lead out of it are refused too. */
  private async locate(path: string): Promise<string> {
    const wanted = resolve(this.folder, isAbsolute(path) ? path : path.trim() || ".");
    // A new file has no real path yet, so go up to a folder that does.
    let existing = wanted;
    let rest = "";
    for (;;) {
      try {
        existing = await realpath(existing);
        break;
      } catch (error) {
        if (!missing(error)) throw error;
        // A link to nowhere would otherwise be written through.
        const link = await lstat(existing).catch(() => null);
        if (link) throw new ProjectError(`${path} is a link that leads nowhere.`);
        rest = join(basename(existing), rest);
        existing = dirname(existing);
      }
    }
    const real = rest ? join(existing, rest) : existing;
    const inside = relative(this.folder, real);
    if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new ProjectError(`${path} is outside the project folder.`);
    }
    const parts = inside.split(sep);
    if (parts.some((part) => part.toLowerCase() === ".git")) {
      throw new ProjectError("The .git folder is off limits. Use git commands instead.");
    }
    if (parts.some((part) => SECRET.test(part))) {
      throw new ProjectError(`${path} may hold passwords or keys, so it can't be used.`);
    }
    return real;
  }

  private name = (path: string): string => relative(this.folder, path);

  private async load(path: string): Promise<{ real: string; content: string }> {
    const real = await this.locate(path);
    let bytes: Buffer;
    try {
      const { size } = await lstat(real);
      if (size > MAX_FILE_BYTES) throw new ProjectError(`${path} is too large to read.`);
      bytes = await readFile(real);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "EISDIR") {
        throw new ProjectError(`${path} is a folder. Use search_files to see what is in it.`);
      }
      if (!missing(error)) throw error;
      throw new ProjectError(`There is no file ${path}. Use search_files to find it.`);
    }
    if (bytes.includes(0)) throw new ProjectError(`${path} is not a text file.`);
    return { real, content: bytes.toString("utf8") };
  }

  /** Part of a file, with line numbers, starting at a line. */
  async read(path: string, start = 1): Promise<string> {
    const { real, content } = await this.load(path);
    this.seen.set(real, content);
    const lines = content.replace(/\n$/, "").split("\n");
    const first = Math.max(1, Math.floor(start));
    if (first > lines.length) {
      throw new ProjectError(`${path} has only ${lines.length} lines.`);
    }
    const shown: string[] = [];
    let length = 0;
    for (const line of lines.slice(first - 1)) {
      const numbered = `${first + shown.length}\t${line}`;
      if (shown.length > 0 && length + numbered.length > MAX_RESULT_LENGTH) break;
      shown.push(numbered.slice(0, MAX_RESULT_LENGTH));
      length += numbered.length + 1;
    }
    const next = first + shown.length;
    const more =
      next <= lines.length
        ? `\n[Lines ${first} to ${next - 1} of ${lines.length}. Read on with start_line ${next}.]`
        : "";
    return shown.join("\n") + more;
  }

  /** What a file is now and what an edit would make of it. Changes nothing. */
  async planEdit(
    path: string,
    oldText: string,
    newText: string,
  ): Promise<{ path: string; before: string; after: string }> {
    const { real, content } = await this.load(path);
    const seen = this.seen.get(real);
    if (seen === undefined) throw new ProjectError(`Use read_file on ${path} before you edit it.`);
    if (seen !== content) {
      throw new ProjectError(`${path} has changed since you read it. Use read_file again.`);
    }
    if (oldText === newText) throw new ProjectError("old_text and new_text are the same.");
    const count = oldText ? content.split(oldText).length - 1 : 0;
    if (count === 0) {
      throw new ProjectError(
        `old_text was not found in ${path}. Copy it exactly, without the line numbers.`,
      );
    }
    if (count > 1) {
      throw new ProjectError(
        `old_text appears ${count} times in ${path}. Include more of the text around it.`,
      );
    }
    // A function, because "$&" in a plain replacement has a special meaning.
    return { path, before: content, after: content.replace(oldText, () => newText) };
  }

  async edit(path: string, oldText: string, newText: string): Promise<string> {
    const { after } = await this.planEdit(path, oldText, newText);
    const real = await this.locate(path);
    await writeFile(real, after);
    this.seen.set(real, after);
    return `Changed ${this.name(real)}.`;
  }

  async create(path: string, content: string): Promise<string> {
    const real = await this.locate(path);
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new ProjectError("That is too long.");
    await mkdir(dirname(real), { recursive: true });
    try {
      await writeFile(real, content, { flag: "wx" });
    } catch (error) {
      if (!["EEXIST", "EISDIR"].includes((error as NodeJS.ErrnoException).code!)) throw error;
      throw new ProjectError(
        `${path} already exists. Use read_file and then edit_file to change part of it.`,
      );
    }
    this.seen.set(real, content);
    return `Created ${this.name(real)}.`;
  }

  /** Files whose name or text has these words in them. With none, lists files. */
  async search(text: string): Promise<string> {
    const files = await this.run(["--files", "--sort", "path"]);
    const wanted = text.trim().toLowerCase();
    if (!wanted) return shorten(files, "files") || "The project has no files.";
    const named = files.filter((file) => file.toLowerCase().includes(wanted));
    const lines = await this.run([
      "--line-number", "--no-heading", "--smart-case", "--fixed-strings", "--sort", "path",
      "--max-count", "5", "--max-columns", String(MAX_LINE_LENGTH), "--max-columns-preview",
      "-e", text.trim(), "./",
    ]); // prettier-ignore
    const parts = [
      named.length ? `Files with that name:\n${shorten(named, "files")}` : "",
      lines.length ? `Lines with that text:\n${shorten(lines, "lines")}` : "",
    ].filter(Boolean);
    return parts.join("\n\n") || `Nothing in the project matches “${text.trim()}”.`;
  }

  private run(args: string[]): Promise<string[]> {
    return new Promise((done, reject) => {
      const child = spawn(
        this.ripgrep,
        ["--no-config", "--hidden", "--color", "never", ...SECRET_GLOBS, ...args],
        { cwd: this.folder, stdio: ["ignore", "pipe", "ignore"] },
      );
      let output = "";
      child.stdout.setEncoding("utf8").on("data", (data: string) => {
        output += data;
        if (output.length > 1_000_000) child.kill();
      });
      child.on("error", reject);
      child.on("close", () =>
        done(
          output
            .split("\n")
            .filter(Boolean)
            .map((line) => line.replace(/^\.\//, "")),
        ),
      );
    });
  }
}

/** As many whole lines as fit in half a result. */
function shorten(lines: string[], what: string): string {
  let length = 0;
  let count = 0;
  while (count < lines.length && length + lines[count]!.length < MAX_RESULT_LENGTH / 2) {
    length += lines[count++]!.length + 1;
  }
  const left = lines.length - count;
  return lines.slice(0, count).join("\n") + (left ? `\n[${left} more ${what} are not shown.]` : "");
}
