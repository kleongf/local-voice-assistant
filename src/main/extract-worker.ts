import { parentPort, workerData } from "node:worker_threads";
import { readFileText } from "./extract";

const { name, bytes } = workerData as { name: string; bytes: Uint8Array };

readFileText(name, bytes).then(
  (text) => parentPort!.postMessage({ text }),
  (error: Error) => parentPort!.postMessage({ error: error.message }),
);
