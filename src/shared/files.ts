import type { FileInfo } from "./types";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Longer than any book, so that one file cannot fill the disk. */
export const MAX_FILE_TEXT = 3_000_000;
export const MAX_FILES_PER_MESSAGE = 10;
export const MAX_FILES_PER_WORKSPACE = 50;
export const MAX_INSTRUCTIONS = 4000;

/** How much of a workspace's files every chat starts with. */
export const SHARED_FILE_TOKENS = 2000;

/**
 * Which of a workspace's files every chat includes from start to end. The rest
 * are searched. Older files come first, so adding one never pushes another out.
 */
export function fitsWhole(files: FileInfo[]): Set<string> {
  let room = SHARED_FILE_TOKENS;
  const whole = new Set<string>();
  for (const { id, tokens } of files) {
    if (tokens > room) continue;
    room -= tokens;
    whole.add(id);
  }
  return whole;
}
