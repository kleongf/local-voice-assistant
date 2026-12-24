/**
 * Puts the artifact Worker on your Cloudflare account and tells the app about
 * it. Run it with "npm run cloud:setup". Running it again updates the Worker.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const WRANGLER = "wrangler@4.177.0";

const dataFolder =
  process.env.ASSISTANT_DATA_DIR ??
  join(homedir(), "Library/Application Support/Local Voice Assistant");
const settingsFile = join(dataFolder, "cloud.json");

function savedToken() {
  try {
    return JSON.parse(readFileSync(settingsFile, "utf8")).token;
  } catch {
    return undefined;
  }
}

const scratch = mkdtempSync(join(tmpdir(), "assistant-cloud-"));
try {
  const token = savedToken() ?? randomBytes(32).toString("hex");
  const secrets = join(scratch, "secrets.json");
  writeFileSync(secrets, JSON.stringify({ TOKEN: token }), { mode: 0o600 });
  const report = join(scratch, "report.jsonl");

  // Signs you in through the browser first, if needed.
  const { status } = spawnSync(
    "npx",
    ["--yes", WRANGLER, "deploy", "--config", "cloud/wrangler.jsonc", "--secrets-file", secrets],
    { stdio: "inherit", env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: report } },
  );
  if (status !== 0) throw new Error("Cloudflare did not accept the Worker. See the message above.");

  const url = readFileSync(report, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find((entry) => entry.type === "deploy")
    ?.targets?.find((target) => target.includes(".workers.dev"));
  if (!url) throw new Error("Cloudflare did not report the Worker's address.");

  mkdirSync(dataFolder, { recursive: true });
  const settings = { url: url.startsWith("https://") ? url : `https://${url}`, token };
  writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  console.log(`\nDone. New artifacts will get public links at ${settings.url}`);
  console.log("Artifacts you already have are uploaded the next time the app starts.");
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
