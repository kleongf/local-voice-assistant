import { Defuddle } from "defuddle/node";
import { parseHTML } from "linkedom";

export interface PageText {
  title: string;
  text: string;
  /** When it was published, if the page says so. */
  published?: string;
}

/** The main text of a web page as Markdown, without its menus and adverts. */
export async function readHtml(html: string, url: string): Promise<PageText> {
  const { document } = parseHTML(html);
  const { title, content, published } = await Defuddle(document, url, {
    markdown: true,
    removeImages: true,
    // It would ask other websites when a page is empty.
    useAsync: false,
  });
  return { title: title || document.title || "", text: withoutLinks(content), published };
}

/** Addresses are long, and the model may not open them anyway. */
function withoutLinks(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, "")
    .replace(/\[((?:[^[\]]|\[[^\]]*\])*)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Decode a page the way its header, or the page itself, says. */
export function decodeHtml(bytes: Uint8Array, type: string): string {
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const name =
    /charset=["']?([\w-]+)/.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(start)?.[1];
  try {
    return new TextDecoder(name ?? "utf-8").decode(bytes);
  } catch {
    // It names an encoding that does not exist.
    return new TextDecoder().decode(bytes);
  }
}
