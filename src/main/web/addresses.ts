import type { Message } from "@shared/types";

/** Finds "https://example.com/a" and also "example.com/a", as people say it. */
const ADDRESS =
  /https?:\/\/[^\s<>"“”`]+|(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}][\p{L}\p{N}-]+(?::\d+)?(?:[/?#][^\s<>"“”`]*)?/giu;

/** Returns null for anything but an ordinary web address. */
export function parseAddress(text: string): URL | null {
  const address = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  url.hash = "";
  return url;
}

/** The same for addresses that differ only in ways that do not matter. */
function keyOf({ host, pathname, search }: URL): string {
  return `${host.replace(/^www\./, "")}${pathname.replace(/\/+$/, "")}${search}`;
}

/**
 * The pages that the model may open: those the user wrote, and those a search
 * has found. Not links on a page, and not addresses the model makes up. A page
 * could otherwise have it open an address with something private in it, and so
 * send that to a stranger.
 */
export function mayOpen(url: URL, messages: Pick<Message, "role" | "content" | "steps">[]) {
  const wanted = keyOf(url);
  const matches = (text: string) => {
    const known = parseAddress(text);
    return known !== null && keyOf(known) === wanted;
  };
  return messages.some(({ role, content, steps }) =>
    role === "user"
      ? (content.match(ADDRESS) ?? []).some(
          (found) => matches(found) || matches(found.replace(/[).,;:!?'’\]}*_]+$/, "")),
        )
      : steps.some(({ web }) => web?.results?.some((result) => matches(result.url))),
  );
}
