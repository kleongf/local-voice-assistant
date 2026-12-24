import { Buffer } from "node:buffer";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

/** Kinds of file whose text we have no way to read. */
const UNREADABLE = "The app can read PDFs, Word documents (.docx), and text or code files.";

const startsWith = (bytes: Uint8Array, start: string) =>
  Buffer.from(bytes.subarray(0, start.length)).toString("latin1") === start;

/** Get the text out of a file, or throw an error that can be shown as it is. */
export async function readFileText(name: string, bytes: Uint8Array): Promise<string> {
  // Asked first, because the PDF library empties the bytes it is given.
  const isPdf = startsWith(bytes, "%PDF-");
  const text = tidy(isPdf ? await readPdf(name, bytes) : await readOther(name, bytes));
  if (text) return text;
  throw new Error(
    isPdf
      ? `“${name}” has no text in it. It may be a scan or a picture, which the app can’t read.`
      : `“${name}” is empty.`,
  );
}

async function readPdf(name: string, bytes: Uint8Array): Promise<string> {
  try {
    const { text } = await extractText(await getDocumentProxy(bytes));
    return text
      .map((page, index) => (page.trim() ? `[Page ${index + 1}]\n${page}` : ""))
      .join("\n\n");
  } catch (error) {
    const locked = (error as Error).name === "PasswordException";
    throw new Error(
      locked
        ? `“${name}” is locked with a password.`
        : `“${name}” could not be read. It may be damaged.`,
      { cause: error },
    );
  }
}

async function readOther(name: string, bytes: Uint8Array): Promise<string> {
  if (/\.docx$/i.test(name)) {
    try {
      return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } catch (error) {
      throw new Error(`“${name}” could not be read. It may be damaged.`, { cause: error });
    }
  }
  const text = decode(bytes);
  if (text === null) throw new Error(`“${name}” can’t be used. ${UNREADABLE}`);
  return text;
}

/** Returns null for something that is not text. */
function decode(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const text = new TextDecoder("windows-1252").decode(bytes);
    // Old text files have accents in that encoding, but no control characters.
    // eslint-disable-next-line no-control-regex
    return /[\x01-\x08\x0e-\x1f]/.test(text) ? null : text;
  }
}

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
