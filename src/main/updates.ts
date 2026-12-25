import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createWriteStream, existsSync, readFileSync } from "node:fs";
import { access, mkdir, rm, statfs } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { AppUpdate, Update, UpdateState } from "@shared/types";
import { SWAP } from "./swap";

const RELEASES = "https://api.github.com/repos/kleongf/local-voice-assistant/releases/latest";
const APP_ID = "com.kleongf.local-voice-assistant";
const APP_FOLDER = "Local Voice Assistant.app";
const CHECK_EVERY_MS = 4 * 60 * 60_000;
/** The download, the unpacked app, and some room, as multiples of the download. */
const SPACE_NEEDED = 5;

const run = promisify(execFile);

/** Something to tell the user, rather than a surprise for the log. */
class UpdateError extends Error {}

interface Options {
  version: string;
  /** The program that is running, inside the app's folder. */
  program: string;
  /** During development and in tests, nothing is replaced. */
  packaged: boolean;
  /** For the download and the version that was replaced. */
  folder: string;
  /** Where to ask for the newest release, instead of GitHub. */
  releases?: string;
  /** Why this copy cannot be updated. */
  off: string | null;
  /** Restarting now would interrupt something. */
  isBusy: () => boolean;
  onChange: (update: AppUpdate) => void;
  quit: () => void;
  log: (line: string) => void;
}

interface Release extends Update {
  url: string;
  sha256: string;
}

/**
 * Replaces the app with the newest release on GitHub.
 *
 * Electron's own updater needs an Apple developer ID, which the app does not
 * have.
 */
export class Updates {
  private now: UpdateState;
  private release: Release | null = null;
  private held = false;
  private hasStarted = false;
  /** This version did not start when it was tried. */
  private broken: string | null = null;
  private abort: AbortController | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: Options) {
    const off =
      options.off ??
      // macOS runs an app from a hidden copy until it has been moved once.
      (options.program.includes("/AppTranslocation/")
        ? "Move the app to Applications first. macOS is running it from a temporary place."
        : null);
    this.now = off ? { state: "off", reason: off } : { state: "none", checkedAt: null };
  }

  get current(): AppUpdate {
    return { version: this.options.version, now: this.now };
  }

  /** The app has opened. Clean up after the last update, and look for the next. */
  started(mayCheck: () => boolean): void {
    if (this.hasStarted || this.now.state === "off") return;
    this.hasStarted = true;
    const failed = join(this.options.folder, "failed");
    if (existsSync(failed)) {
      this.broken = readFileSync(failed, "utf8").trim();
      const message = `Version ${this.broken} did not start, so the version before it was put back.`;
      this.options.log(`[update] ${message}`);
      this.set({ state: "failed", message, update: null });
    }
    const check = () => {
      if (mayCheck()) void this.look(true);
    };
    void this.clean().then(check);
    this.timer = setInterval(check, CHECK_EVERY_MS);
  }

  close(): void {
    clearInterval(this.timer);
    this.abort?.abort();
  }

  hold(held: boolean): void {
    this.held = held;
  }

  check(): Promise<void> {
    return this.look(false);
  }

  /** An automatic check says nothing when it fails, as it does without internet. */
  private async look(automatic: boolean): Promise<void> {
    const before = this.now;
    if (!["none", "available", "failed"].includes(before.state)) return;
    this.set({ state: "checking" });
    try {
      const release = await this.findRelease();
      const isNew = release && isNewer(release.version, this.options.version);
      if (isNew && automatic && release.version === this.broken) return this.set(before);
      this.release = isNew ? release : null;
      if (isNew) this.set({ state: "available", update: updateOf(release) });
      else if (automatic && before.state === "failed") this.set(before);
      else this.set({ state: "none", checkedAt: Date.now() });
    } catch (error) {
      if (automatic) {
        this.options.log(`[update] ${String(error)}`);
        this.set(before);
      } else {
        this.fail(error, null);
      }
    }
  }

  async install(): Promise<void> {
    const { release } = this;
    if (!release || !["available", "failed"].includes(this.now.state)) return;
    const update = updateOf(release);
    const abort = new AbortController();
    this.abort = abort;
    this.set({ state: "downloading", update, done: 0 });
    try {
      const app = await this.checkPlace(release);
      const unpacked = await this.download(release, abort.signal);
      this.set({ state: "waiting", update });
      while (this.held || this.options.isBusy()) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        abort.signal.throwIfAborted();
      }
      this.set({ state: "installing", update });
      this.swap(app, unpacked, release.version);
    } catch (error) {
      await this.clean();
      if (abort.signal.aborted) this.set({ state: "available", update });
      else this.fail(error, update);
    } finally {
      this.abort = null;
    }
  }

  cancel(): void {
    this.abort?.abort();
  }

  private async findRelease(): Promise<Release | null> {
    const answer = await get(this.options.releases ?? RELEASES, AbortSignal.timeout(20_000));
    // Nothing has been released yet.
    if (answer.status === 404) return null;
    // Without an account, GitHub answers 60 questions an hour.
    if (answer.status === 403 || answer.status === 429) {
      throw new UpdateError("GitHub is not taking more questions right now. Try again in an hour.");
    }
    if (!answer.ok) throw unreachable(answer.status);
    return readRelease(await answer.text());
  }

  /** Returns the folder of the app, if it can be replaced. */
  private async checkPlace(release: Release): Promise<string> {
    const app = resolve(this.options.program, "../../..");
    if (this.options.packaged && !app.endsWith(".app")) throw new Error(`${app} is not an app.`);
    try {
      await access(app, constants.W_OK);
      await access(dirname(app), constants.W_OK);
    } catch {
      throw new UpdateError(`This Mac account may not change the app in ${dirname(app)}.`);
    }
    await this.clean();
    await mkdir(this.options.folder, { recursive: true });
    const { bavail, bsize } = await statfs(this.options.folder);
    const needed = release.size * SPACE_NEEDED;
    if (bavail * bsize < needed) {
      throw new UpdateError(
        `The update needs ${gigabytes(needed)} GB of free disk space, and there are ${gigabytes(bavail * bsize)} GB.`,
      );
    }
    return app;
  }

  /** Returns the new app, unpacked and checked. */
  private async download(release: Release, signal: AbortSignal): Promise<string> {
    const { folder } = this.options;
    const zip = join(folder, "update.zip");
    const hash = createHash("sha256");
    const answer = await get(release.url, signal);
    if (!answer.ok || !answer.body) throw unreachable(answer.status);
    let done = 0;
    let shownAt = 0;
    const count = async function* (this: Updates, chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        hash.update(chunk);
        done += chunk.length;
        if (Date.now() - shownAt > 200) {
          shownAt = Date.now();
          this.set({ state: "downloading", update: updateOf(release), done });
        }
        yield chunk;
      }
    }.bind(this);
    try {
      await pipeline(answer.body, count, createWriteStream(zip), { signal });
    } catch (error) {
      signal.throwIfAborted();
      const full = (error as NodeJS.ErrnoException).code === "ENOSPC";
      throw full ? new UpdateError("The disk is full.") : unreachable(error);
    }
    this.set({ state: "downloading", update: updateOf(release), done });
    if (hash.digest("hex") !== release.sha256) {
      throw new UpdateError("The download was damaged. Try again.");
    }
    const unpacked = join(folder, "new");
    await run("ditto", ["-x", "-k", zip, unpacked], { signal });
    await rm(zip);
    const app = join(unpacked, APP_FOLDER);
    await run("codesign", ["--verify", "--deep", "--strict", app], { signal });
    const read = async (key: string) => {
      const plist = join(app, "Contents/Info.plist");
      return (await run("plutil", ["-extract", key, "raw", plist], { signal })).stdout.trim();
    };
    const id = await read("CFBundleIdentifier");
    const version = await read("CFBundleShortVersionString");
    if (id !== APP_ID || version !== release.version) {
      throw new UpdateError("The download is not the version it should be.");
    }
    return app;
  }

  /** Leave the rest to a small script, because the app cannot replace itself while it runs. */
  private swap(app: string, unpacked: string, version: string): void {
    // "open" starts the app afresh, so what a test has set is passed along.
    const test = Object.entries(process.env)
      .filter(([name]) => name.startsWith("ASSISTANT_"))
      .flatMap(([name, value]) => ["--env", `${name}=${value}`]);
    this.options.log(`[update] replacing ${this.options.version} with ${version}`);
    if (!this.options.packaged) return this.options.quit();
    spawn(
      "/bin/sh",
      // prettier-ignore
      ["-c", SWAP, "update", String(process.pid), app, unpacked, this.options.folder, version, ...test],
      { detached: true, stdio: "ignore", cwd: "/" },
    ).unref();
    this.options.quit();
  }

  private async clean(): Promise<void> {
    // Electron's own functions take the app.asar inside an app for a folder, and
    // cannot delete it.
    await run("/bin/rm", ["-rf", this.options.folder]).catch((error: unknown) =>
      this.options.log(`[update] ${String(error)}`),
    );
  }

  private fail(error: unknown, update: Update | null): void {
    this.options.log(`[update] ${String(error)}`);
    const message =
      error instanceof UpdateError ? error.message : "The update did not work. Try again.";
    this.set({ state: "failed", message, update });
  }

  private set(now: UpdateState): void {
    this.now = now;
    this.options.onChange(this.current);
  }
}

function updateOf({ version, notes, size }: Release): Update {
  return { version, notes, size };
}

async function get(url: string, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { signal });
  } catch (error) {
    throw unreachable(error);
  }
}

function unreachable(cause: unknown): UpdateError {
  return new UpdateError("GitHub can’t be reached. Check your connection.", { cause });
}

export function readRelease(json: string): Release {
  const { tag_name, body, assets } = JSON.parse(json) as {
    tag_name: string;
    body: string | null;
    assets: { name: string; size: number; digest: string | null; browser_download_url: string }[];
  };
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag_name)?.[1];
  const zip = assets.find(({ name }) => name.endsWith(".zip"));
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(zip?.digest ?? "")?.[1];
  if (!version || !zip || !sha256) {
    throw new UpdateError(`The release ${tag_name} on GitHub is not complete.`);
  }
  return {
    version,
    url: zip.browser_download_url,
    size: zip.size,
    sha256,
    // GitHub writes "* Title by @someone in https://…" for each pull request.
    notes: [...(body ?? "").matchAll(/^\* (.+?) by @\S+ in https:\S+$/gm)].map(
      ([, title]) => title!,
    ),
  };
}

export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((text) => text.split(".").map(Number));
  const at = a!.findIndex((part, index) => part !== b![index]);
  return at !== -1 && a![at]! > (b![at] ?? 0);
}

const gigabytes = (bytes: number) => (bytes / 1e9).toFixed(1);
