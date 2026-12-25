import type { ExtractJob, ExtractResult } from "./extract-worker";
import createWorker from "./extract-worker?nodeWorker";
import type { Download } from "./web/download";
import type { PageText } from "./web/read-html";

const TIME_LIMIT_MS = 60_000;
const PAGE_TIME_LIMIT_MS = 15_000;

/**
 * Read a file's text in a thread of its own, so that a big or broken file
 * cannot freeze the app.
 */
export async function readFileInBackground(name: string, bytes: Uint8Array): Promise<string> {
  return (await extract({ name, bytes }, `“${name}”`, TIME_LIMIT_MS)).text;
}

/** The same for something from the web. */
export function readPageInBackground(page: Download): Promise<PageText> {
  return extract({ page }, "This page", PAGE_TIME_LIMIT_MS);
}

function extract(job: ExtractJob, what: string, limit: number): Promise<PageText> {
  return new Promise((resolve, reject) => {
    const worker = createWorker({ workerData: job });
    const fail = () => reject(new Error(`${what} could not be read.`));
    const timer = setTimeout(() => {
      reject(new Error(`${what} took too long to read.`));
      void worker.terminate();
    }, limit);
    worker.once("message", (result: ExtractResult) => {
      if ("error" in result) reject(new Error(result.error));
      else resolve(result);
      void worker.terminate();
    });
    worker.once("error", fail);
    worker.once("exit", () => {
      clearTimeout(timer);
      // Does nothing if there was already a result.
      fail();
    });
  });
}
