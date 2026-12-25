/**
 * The web pages for artifacts. The app serves them on this computer and a
 * Cloudflare Worker serves them publicly, both with the code below.
 */

export interface StoredArtifact {
  name: string;
  content: string;
  /** Changes whenever the content does. */
  version: string;
}

/** What `/a/<id>/data` returns to the page. */
export type ArtifactData = StoredArtifact;

export const MAX_ARTIFACT_BYTES = 1_000_000;

export function extension(name: string): string {
  return /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
}

const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  // Also keeps a web page made by the model from sending itself elsewhere.
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * A web page made by the model may run its own scripts, but it is kept away
 * from the other artifacts and from the internet.
 */
const CONTENT_POLICY = [
  "sandbox allow-scripts allow-forms allow-modals",
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "form-action 'none'",
].join("; ");

const COMMON_HEADERS = {
  "Cache-Control": "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  // Anyone with the link can open it, but search engines should not list it.
  "X-Robots-Tag": "noindex",
};

const CONTENT_TYPES: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  svg: "image/svg+xml",
};

const notFound = () => new Response("Not found", { status: 404, headers: COMMON_HEADERS });

/** The artifact ID in an address, and what is wanted from it. */
export function parsePath(pathname: string): { id: string; part: string } | null {
  const match = /^\/a\/([0-9a-f-]{36})(?:\/(data|raw|download))?\/?$/.exec(pathname);
  return match && { id: match[1]!, part: match[2] ?? "page" };
}

/** Answer a GET request for an artifact, or return null for any other address. */
export async function respond(
  request: Request,
  read: (id: string) => Promise<StoredArtifact | null>,
  readPage: () => Promise<BodyInit | null>,
): Promise<Response | null> {
  const wanted = parsePath(new URL(request.url).pathname);
  if (!wanted) return null;

  if (wanted.part === "page") {
    // The page itself explains when an artifact is missing.
    return new Response(await readPage(), {
      headers: {
        ...COMMON_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": PAGE_POLICY,
      },
    });
  }

  const artifact = await read(wanted.id);
  if (!artifact) return notFound();
  const etag = `"${artifact.version}"`;
  // A proxy that compresses the answer marks the tag as weak.
  if (request.headers.get("If-None-Match")?.replace(/^W\//, "") === etag) {
    return new Response(null, { status: 304, headers: { ...COMMON_HEADERS, ETag: etag } });
  }
  if (wanted.part === "data") {
    return Response.json(artifact satisfies ArtifactData, {
      headers: { ...COMMON_HEADERS, ETag: etag },
    });
  }
  const type = CONTENT_TYPES[extension(artifact.name)] ?? "text/plain";
  return new Response(artifact.content, {
    headers: {
      ...COMMON_HEADERS,
      ETag: etag,
      "Content-Type": `${type}; charset=utf-8`,
      "Content-Security-Policy": CONTENT_POLICY,
      ...(wanted.part === "download" && {
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(artifact.name)}`,
      }),
    },
  });
}
