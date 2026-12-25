import type { WebResult } from "@shared/types";
import { parseHTML } from "linkedom";
import { parseAddress } from "./addresses";
import { cleanLine } from "./clean";
import { WebError } from "./error";

/** Needs no account or key. Tests use a page of their own. */
export const SEARCH_URL = "https://html.duckduckgo.com/html/";

const TIME_LIMIT_MS = 15_000;
const MAX_RESULTS = 6;

export interface FoundPage extends WebResult {
  about: string;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Search with DuckDuckGo's plain page, which is made for browsers without JavaScript. */
export async function searchWeb(
  query: string,
  { fetch, url, signal }: { fetch: Fetch; url: string; signal: AbortSignal },
): Promise<FoundPage[]> {
  let status: number;
  let html: string;
  try {
    const response = await fetch(`${url}?${new URLSearchParams({ q: query })}`, {
      credentials: "omit",
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIME_LIMIT_MS)]),
    });
    status = response.status;
    html = await response.text();
  } catch (error) {
    signal.throwIfAborted();
    throw new WebError("The search did not work. This Mac may be offline.", { cause: error });
  }
  const found = readResults(html);
  if (found.length) return found;
  // It answers 202 and shows a puzzle when it takes the app for a robot.
  if (status === 202 || /anomaly-modal|anomaly\.js/.test(html)) {
    throw new WebError("DuckDuckGo is refusing searches from this Mac for now. Try again later.");
  }
  if (status !== 200) throw new WebError(`The search failed with error ${status}.`);
  // Its own words for "nothing found". Anything else means the page has changed.
  if (/no-results|no\s+results/i.test(html)) return [];
  throw new WebError("The app could not make sense of the search results.");
}

export function readResults(html: string): FoundPage[] {
  const { document } = parseHTML(html);
  const found = new Map<string, FoundPage>();
  for (const result of document.querySelectorAll(".result:not(.result--ad)")) {
    const link = result.querySelector("a.result__a");
    const href = link?.getAttribute("href");
    if (!href || !URL.canParse(href, SEARCH_URL)) continue;
    // Links lead through DuckDuckGo, with the real address inside.
    const through = new URL(href, SEARCH_URL);
    const address = parseAddress(through.searchParams.get("uddg") ?? through.href);
    if (!address || address.hostname.endsWith("duckduckgo.com")) continue;
    found.set(address.href, {
      title: cleanLine(link!.textContent, 100),
      url: address.href,
      about: cleanLine(result.querySelector(".result__snippet")?.textContent ?? "", 240),
    });
    if (found.size === MAX_RESULTS) break;
  }
  return [...found.values()];
}
