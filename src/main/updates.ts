import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream, existsSync, readFileSync } from "node:fs";
import { access, mkdir, rm, stat, statfs } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { AppUpdate, Update, UpdateState } from "@shared/types";
import { SWAP } from "./swap";

const REPOSITORY = "kleongf/local-voice-assistant";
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
  /** Where GitHub's command line tool is, if not in the usual places. */
  gh?: string;
  /** Why this copy cannot be updated. */
  off: string | null;
  /** Restarting now would interrupt something. */
  isBusy: () => boolean;
  onChange: (update: AppUpdate) => void;
  quit: () => void;
  log: (line: string) => void;
}

interface Release extends Update {
  tag: string;
  file: string;
  sha256: string;
}

/**
 * Replaces the app with the newest release on GitHub.
 *
 * The repository is private, so GitHub's own tool does the talking, with the
 * sign-in it already has. This app never sees it. Electron's own updater needs
 * an Apple developer ID, which the app does not have.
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
    let answer: string;
    try {
      answer = await this.gh(["api", `repos/${REPOSITORY}/releases/latest`]);
    } catch (error) {
      // GitHub gives the same answer when there is no release and when the
      // account may not see the repository.
      if (error instanceof Error && error.message.includes("HTTP 404")) {
        const seen = await this.gh(["api", `repos/${REPOSITORY}`]).catch(() => null);
        if (seen) return null;
        throw new UpdateError("The GitHub account on this Mac can’t see the app’s repository.");
      }
      throw error;
    }
    return readRelease(answer);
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
    const progress = setInterval(() => {
      void stat(zip).then(
        ({ size }) => {
          if (this.now.state === "downloading") this.set({ ...this.now, done: size });
        },
        () => {},
      );
    }, 300);
    try {
      await this.gh(
        // prettier-ignore
        ["release", "download", release.tag, "--repo", REPOSITORY, "--pattern", release.file, "--output", zip],
        signal,
      );
    } finally {
      clearInterval(progress);
    }
    if ((await sha256(zip)) !== release.sha256) {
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

  private async gh(args: string[], signal?: AbortSignal): Promise<string> {
    const program = this.options.gh ?? findGh();
    if (!program) {
      throw new UpdateError(
        "Updates come through GitHub’s command line tool, which is not on this Mac. Install it with “brew install gh”, then run “gh auth login”.",
      );
    }
    try {
      const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" };
      const { stdout } = await run(program, args, { env, signal, maxBuffer: 10_000_000 });
      return stdout;
    } catch (error) {
      signal?.throwIfAborted();
      const { code, stderr = "" } = error as { code?: unknown; stderr?: string };
      this.options.log(`[update] gh: ${stderr.trim() || String(error)}`);
      // The tool's exit code for a missing sign-in is 4.
      if (code === 4 || stderr.includes("HTTP 401")) {
        throw new UpdateError(
          "GitHub’s command line tool is not signed in. Run “gh auth login” in Terminal, then try again.",
          { cause: error },
        );
      }
      if (stderr.includes("HTTP 404")) throw new Error("HTTP 404", { cause: error });
      throw new UpdateError("GitHub can’t be reached. Check your connection.", { cause: error });
    }
  }

  private async clean(): Promise<void> {
    await rm(this.options.folder, { recursive: true, force: true }).catch((error: unknown) =>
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

/** An app opened from the Finder does not know where Homebrew's programs are. */
function findGh(): string | undefined {
  const places = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(homedir(), ".local/bin"),
    ...(process.env.PATH ?? "").split(delimiter),
  ];
  return places.map((place) => join(place, "gh")).find((path) => existsSync(path));
}

export function readRelease(json: string): Release {
  const { tag_name, body, assets } = JSON.parse(json) as {
    tag_name: string;
    body: string | null;
    assets: { name: string; size: number; digest: string | null }[];
  };
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag_name)?.[1];
  const zip = assets.find(({ name }) => name.endsWith(".zip"));
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(zip?.digest ?? "")?.[1];
  if (!version || !zip || !sha256) {
    throw new UpdateError(`The release ${tag_name} on GitHub is not complete.`);
  }
  return {
    version,
    tag: tag_name,
    file: zip.name,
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

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

const gigabytes = (bytes: number) => (bytes / 1e9).toFixed(1);
