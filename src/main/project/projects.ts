import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { relative } from "node:path";
import { shellPath } from "shell-path";
import { ProjectError, ProjectFiles } from "./files";
import { RestorePoints } from "./restore";

/** The project folders in use, and what is needed to work in them. */
export class Projects {
  readonly restorePoints: RestorePoints;
  /** By chat. Each remembers which files its model has read. */
  private readonly open = new Map<string, ProjectFiles>();
  private path: Promise<void> | null = null;

  constructor(
    private readonly dataFolder: string,
    restoreFolder: string,
    private readonly ripgrep: string,
  ) {
    this.restorePoints = new RestorePoints(restoreFolder);
  }

  /** Says why a folder cannot be a project, by throwing. */
  check(folder: string): void {
    const holds = (inner: string) => {
      const path = relative(realpathSync(folder), realpathSync(inner));
      return path === "" || !path.startsWith("..");
    };
    if (holds(homedir())) {
      throw new Error("Choose the folder of one project, not your whole home folder.");
    }
    if (holds(this.dataFolder)) {
      throw new Error("That folder holds this app’s own data. Choose the folder of one project.");
    }
  }

  async files(chatId: string, folder: string): Promise<ProjectFiles> {
    this.path ??= findPrograms();
    await this.path;
    let files: ProjectFiles;
    try {
      files = await ProjectFiles.open(folder, this.ripgrep);
    } catch {
      throw new ProjectError(
        `The project folder ${folder} can’t be opened. Choose it again on the workspace’s page.`,
      );
    }
    const before = this.open.get(chatId);
    if (before?.folder === files.folder) return before;
    this.open.set(chatId, files);
    return files;
  }

  forget(chatId: string): void {
    this.open.delete(chatId);
  }
}

/** An app opened from the Finder does not know where tools like Node are. */
async function findPrograms(): Promise<void> {
  if (process.platform !== "darwin") return;
  const path = await shellPath().catch(() => undefined);
  if (path) process.env.PATH = path;
}
