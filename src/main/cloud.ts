import { readFile } from "node:fs/promises";
import type { StoredArtifact } from "@shared/artifact-pages";
import type { Cloud } from "./artifacts";

/** Written by `npm run cloud:setup`. */
export interface CloudSettings {
  url: string;
  token: string;
}

/** The Worker in cloud/worker.ts. Another service only needs these three methods. */
export class CloudflareCloud implements Cloud {
  constructor(private readonly settings: CloudSettings) {}

  link(id: string): string {
    return new URL(`/a/${id}`, this.settings.url).toString();
  }

  async upload(id: string, artifact: StoredArtifact): Promise<void> {
    await this.request(id, "PUT", JSON.stringify(artifact));
  }

  async remove(id: string): Promise<void> {
    await this.request(id, "DELETE");
  }

  private async request(id: string, method: string, body?: string): Promise<void> {
    const response = await fetch(this.link(id), {
      method,
      body,
      headers: { Authorization: `Bearer ${this.settings.token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`The cloud answered with an error (${response.status}).`);
  }
}

/** Returns null until a cloud has been set up. */
export async function readCloud(file: string): Promise<Cloud | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return null;
  }
  const { url, token } = JSON.parse(text) as CloudSettings;
  return new CloudflareCloud({ url, token });
}
