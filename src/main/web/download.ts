import fetch from "node-fetch";
import { useAgent as agentFor } from "request-filtering-agent";
import { parseAddress } from "./addresses";
import { WebError } from "./error";

const TIME_LIMIT_MS = 20_000;
const MAX_BYTES = 8_000_000;
const MAX_REDIRECTS = 5;

export interface Download {
  /** After any redirects. */
  url: string;
  /** In lowercase, such as "text/html; charset=utf-8". */
  type: string;
  bytes: Uint8Array;
}

/**
 * Download a page. Addresses in the home network and on this Mac are refused,
 * whatever name they hide behind, because web pages have no business there.
 * The check is made for each redirect too, on the address really connected to.
 */
export async function download(
  address: URL,
  { signal, allowLocal = false }: { signal: AbortSignal; allowLocal?: boolean },
): Promise<Download> {
  try {
    const response = await fetch(address, {
      agent: (url) => {
        if (!parseAddress(url.href)) throw new WebError("This is not a web page.");
        return agentFor(url.href, {
          allowPrivateIPAddress: allowLocal,
          allowMetaIPAddress: false,
        });
      },
      follow: MAX_REDIRECTS,
      size: MAX_BYTES,
      headers: {
        Accept: "text/html,application/xhtml+xml,application/pdf,text/*;q=0.9,*/*;q=0.5",
        "Accept-Language": "en,*;q=0.5",
        "User-Agent": "Mozilla/5.0 (compatible; LocalVoiceAssistant/0.1)",
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIME_LIMIT_MS)]),
    });
    if (!response.ok) {
      response.body?.resume();
      const refused = [401, 403, 429, 451, 503].includes(response.status);
      throw new WebError(
        refused
          ? `The website refused to show this page to the app (error ${response.status}).`
          : `The page could not be opened (error ${response.status}).`,
      );
    }
    return {
      url: response.url,
      type: (response.headers.get("content-type") ?? "").toLowerCase(),
      bytes: new Uint8Array(await response.arrayBuffer()),
    };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof WebError) throw error;
    const { name, message, type } = error as Error & { type?: string };
    if (type === "max-size") throw new WebError("The page is too large.", { cause: error });
    if (name === "TimeoutError" || name === "AbortError") {
      throw new WebError("The page took too long to answer.", { cause: error });
    }
    if (/is not allowed/.test(message)) {
      throw new WebError("The app does not open addresses in a private network.", { cause: error });
    }
    throw new WebError("The page could not be reached.", { cause: error });
  }
}
