import { parentPort, workerData } from "node:worker_threads";
import { readFileText } from "./extract";
import type { Download } from "./web/download";
import type { PageText } from "./web/read-html";
import { readPage } from "./web/read-page";

export type ExtractJob = { name: string; bytes: Uint8Array } | { page: Download };
export type ExtractResult = PageText | { error: string };

async function read(job: ExtractJob): Promise<PageText> {
  if ("page" in job) return readPage(job.page);
  return { title: job.name, text: await readFileText(job.name, job.bytes) };
}

read(workerData as ExtractJob).then(
  (result) => parentPort!.postMessage(result),
  (error: Error) => parentPort!.postMessage({ error: error.message }),
);
