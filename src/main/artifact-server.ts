import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { respond, type StoredArtifact } from "@shared/artifact-pages";

/** Always the same if it is free, so that links keep working after a restart. */
const PORT = 47_821;

const TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

/** Serves artifacts to browsers on this computer, and to nothing else. */
export class ArtifactServer {
  private server: Server | null = null;
  private port = PORT;

  constructor(
    /** The built page that shows an artifact. */
    private readonly pageFolder: string,
    private readonly read: (id: string) => Promise<StoredArtifact | null>,
    private readonly log: (line: string) => void,
  ) {}

  link(id: string): string {
    return `http://127.0.0.1:${this.port}/a/${id}`;
  }

  async start(port = PORT): Promise<void> {
    const server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        this.log(`[artifact server] ${String(error)}`);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    const listen = (wanted: number) =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(wanted, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
    await listen(port).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EADDRINUSE") throw error;
      this.log(`[artifact server] Port ${port} is taken, so links will differ this time.`);
      return listen(0);
    });
    this.port = (server.address() as AddressInfo).port;
    this.server = server;
  }

  stop(): void {
    this.server?.close();
    this.server?.closeAllConnections();
  }

  private async handle(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
    const host = `127.0.0.1:${this.port}`;
    // A website can point its own name at this computer. It would show here.
    if (incoming.headers.host !== host || incoming.method !== "GET") {
      outgoing.writeHead(403).end();
      return;
    }
    const request = new Request(new URL(incoming.url ?? "/", `http://${host}`), {
      headers: { "If-None-Match": incoming.headers["if-none-match"] ?? "" },
    });
    const response =
      (await respond(request, this.read, () => readFile(join(this.pageFolder, "index.html")))) ??
      (await this.asset(new URL(request.url).pathname));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  }

  /** The page's own scripts, styles, and fonts. */
  private async asset(pathname: string): Promise<Response> {
    const name = /^\/assets\/([\w.-]+)$/.exec(pathname)?.[1];
    const type = name && TYPES[extname(name)];
    if (!type) return new Response("Not found", { status: 404 });
    try {
      return new Response(await readFile(join(this.pageFolder, "assets", name)), {
        headers: { "Content-Type": type, "Cache-Control": "max-age=31536000, immutable" },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }
}
