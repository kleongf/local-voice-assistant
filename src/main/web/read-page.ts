import { readFileText } from "../extract";
import type { Download } from "./download";
import { decodeHtml, type PageText, readHtml } from "./read-html";

/** The text of a web page, or of a file on the web, such as a PDF. */
export async function readPage({ url, type, bytes }: Download): Promise<PageText> {
  if (!type || type.includes("html")) return readHtml(decodeHtml(bytes, type), url);
  const name = new URL(url).pathname.split("/").at(-1) || url;
  return { title: name, text: await readFileText(name, bytes) };
}
