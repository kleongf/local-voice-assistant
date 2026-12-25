/**
 * Public links for artifacts, on Cloudflare Workers. Anyone can read an
 * artifact if they have its link. Only the app can change one.
 */
import {
  MAX_ARTIFACT_BYTES,
  parsePath,
  respond,
  type StoredArtifact,
} from "../src/shared/artifact-pages";

interface Env {
  TOKEN: string;
  ASSETS: { fetch: (request: Request | string) => Promise<Response> };
  ARTIFACTS: {
    idFromName: (name: string) => unknown;
    get: (id: unknown) => { fetch: (url: string, init?: RequestInit) => Promise<Response> };
  };
}

interface Storage {
  get: (key: string) => Promise<StoredArtifact | undefined>;
  put: (key: string, value: StoredArtifact) => Promise<void>;
  deleteAll: () => Promise<void>;
}

/** Holds one artifact. A reader always gets the newest version. */
export class ArtifactObject {
  private readonly storage: Storage;

  constructor(state: { storage: Storage }) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === "PUT") {
      await this.storage.put("artifact", (await request.json()) as StoredArtifact);
    } else if (request.method === "DELETE") {
      await this.storage.deleteAll();
    } else {
      return Response.json((await this.storage.get("artifact")) ?? null);
    }
    return new Response(null, { status: 204 });
  }
}

async function isApp(request: Request, token: string): Promise<boolean> {
  // Comparing hashes takes the same time however much of a guess is right.
  const hash = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).join();
  const given = request.headers.get("Authorization") ?? "";
  return !!token && (await hash(given)) === (await hash(`Bearer ${token}`));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const object = (id: string) => env.ARTIFACTS.get(env.ARTIFACTS.idFromName(id));
    if (request.method === "GET") {
      const response = await respond(
        request,
        async (id) =>
          (await (await object(id).fetch("https://artifact/")).json()) as StoredArtifact,
        async () => (await env.ASSETS.fetch(new URL("/", request.url).toString())).body,
      );
      return response ?? new Response("Not found", { status: 404 });
    }

    if (request.method !== "PUT" && request.method !== "DELETE") {
      return new Response(null, { status: 405 });
    }
    if (!(await isApp(request, env.TOKEN))) return new Response(null, { status: 401 });
    const wanted = parsePath(new URL(request.url).pathname);
    if (wanted?.part !== "page") return new Response("Not found", { status: 404 });
    if (request.method === "DELETE") {
      return object(wanted.id).fetch("https://artifact/", { method: "DELETE" });
    }
    const { name, content, version } = (await request.json()) as Partial<StoredArtifact>;
    if (typeof name !== "string" || typeof content !== "string" || typeof version !== "string") {
      return new Response("Invalid artifact", { status: 400 });
    }
    if (new TextEncoder().encode(content).length > MAX_ARTIFACT_BYTES) {
      return new Response("Too large", { status: 413 });
    }
    return object(wanted.id).fetch("https://artifact/", {
      method: "PUT",
      body: JSON.stringify({ name, content, version }),
    });
  },
};
