import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { DEFAULT_SETTINGS, type Settings, withChanges } from "@shared/settings";

/** Keeps the settings in a small file that can also be read and edited by hand. */
export class SettingsFile {
  current: Settings;

  constructor(
    private readonly path: string,
    log: (line: string) => void,
  ) {
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`[settings] ${String(error)}`);
    }
    this.current = withChanges(DEFAULT_SETTINGS, saved);
  }

  change(changes: unknown): Settings {
    this.current = withChanges(this.current, changes);
    // Renaming replaces the file in one step, so a crash cannot leave half of it.
    const unfinished = `${this.path}.new`;
    writeFileSync(unfinished, `${JSON.stringify(this.current, null, 2)}\n`);
    renameSync(unfinished, this.path);
    return this.current;
  }
}
