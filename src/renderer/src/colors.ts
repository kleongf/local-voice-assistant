import type { CSSProperties } from "react";
import { extension } from "@shared/artifact-pages";
import type { Workspace } from "@shared/types";

/** For the "tone" classes in styles.css, which color one thing by its own hue. */
export const tone = (hue: number) => ({ "--tone": hue }) as CSSProperties;

const FILE_HUES: [number, string[]][] = [
  [25, ["pdf"]],
  [255, ["doc", "docx", "txt", "rtf"]],
  [293, ["md", "markdown"]],
  [50, ["html", "htm", "css", "svg"]],
  [95, ["csv", "tsv", "json", "yaml", "yml", "toml", "xml", "sql"]],
];
const CODE_HUE = 160;

export function fileTone(name: string): CSSProperties {
  const type = extension(name);
  return tone(FILE_HUES.find(([, types]) => types.includes(type))?.[0] ?? CODE_HUE);
}

/** Goes around the color wheel by the golden angle, so workspaces made in a row look different. */
export function workspaceTone(workspaces: Workspace[], { createdAt }: Workspace): CSSProperties {
  const older = workspaces.filter((other) => other.createdAt < createdAt).length;
  return tone((15 + older * 137.5) % 360);
}
