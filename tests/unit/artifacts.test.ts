import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StoredArtifact } from "@shared/artifact-pages";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import worker, { ArtifactObject } from "../../cloud/worker";
import { ArtifactServer } from "../../src/main/artifact-server";
import { Artifacts, cleanName, type Cloud } from "../../src/main/artifacts";
import { CloudflareCloud } from "../../src/main/cloud";
import { ChatStore } from "../../src/main/db";

let folder: string;
let store: ChatStore;
let cloud: Cloud | null;
let artifacts: Artifacts;
let chatId: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "artifacts-test-"));
  store = new ChatStore(":memory:");
  cloud = null;
  artifacts = new Artifacts(folder, store, () => Promise.resolve(cloud), {
    onChange: () => {},
    log: () => {},
  });
  chatId = store.createChat("Files").id;
});

afterEach(async () => {
  artifacts.close();
  await artifacts.sync();
  store.close();
  rmSync(folder, { recursive: true });
  vi.unstubAllGlobals();
});

test("names from the model cannot leave the folder", () => {
  expect(cleanName("../../etc/passwd")).toBe("passwd.md");
  expect(cleanName("C:\\files\\Q1 report.HTML")).toBe("Q1 report.HTML");
  expect(cleanName("résumé.md")).toBe("résumé.md");
  expect(cleanName(".env")).toBe("env.md");
  expect(() => cleanName("../..")).toThrow("needs a name");
});

describe("Artifacts", () => {
  test("writing the same name again replaces the file, whatever its case", async () => {
    const first = await artifacts.write(chatId, "Plan.md", "one");
    const again = await artifacts.write(chatId, "plan.md", "two");
    expect(again.id).toBe(first.id);
    expect(readFileSync(artifacts.path(first), "utf8")).toBe("two");
    const other = await artifacts.write(store.createChat("Other").id, "plan.md", "three");
    expect(other.id).not.toBe(first.id);
  });

  test("an edit has to match exactly one place", async () => {
    await artifacts.write(chatId, "a.md", "x y x");
    await expect(artifacts.edit(chatId, "a.md", "x", "z")).rejects.toThrow("appears 2 times");
    await expect(artifacts.edit(chatId, "a.md", "", "z")).rejects.toThrow("not found");
    await expect(artifacts.edit(chatId, "b.md", "x", "z")).rejects.toThrow("are: a.md");
    await artifacts.edit(chatId, "a.md", "y", "z");
    expect((await artifacts.readByName(chatId, "a.md")).content).toBe("x z x");
  });

  test("deleting a chat deletes its files, and the public copy once that is possible", async () => {
    const uploaded = new Map<string, string>();
    let online = true;
    cloud = {
      link: (id) => `https://example.com/a/${id}`,
      upload: (id, { content }) => Promise.resolve(void uploaded.set(id, content)),
      remove: (id) =>
        online ? Promise.resolve(void uploaded.delete(id)) : Promise.reject(new Error("offline")),
    };
    const row = await artifacts.write(chatId, "a.md", "one");
    await artifacts.sync();
    expect(uploaded.get(row.id)).toBe("one");
    expect(await artifacts.list(chatId, () => "local")).toEqual([
      { id: row.id, name: "a.md", url: "local", publicUrl: `https://example.com/a/${row.id}` },
    ]);

    // Edits made in another program count too.
    writeFileSync(artifacts.path(row), "edited");
    await artifacts.sync();
    expect(uploaded.get(row.id)).toBe("edited");

    online = false;
    store.deleteChat(chatId);
    await artifacts.sync();
    expect(existsSync(artifacts.path(row))).toBe(false);
    expect(await artifacts.read(row.id)).toBeNull();
    expect(uploaded.size).toBe(1);
    online = true;
    await artifacts.sync();
    expect(uploaded.size).toBe(0);
    expect(store.listAllArtifacts()).toEqual([]);
  });
});

describe("the page on this computer", () => {
  let server: ArtifactServer;
  beforeEach(async () => {
    const page = join(folder, "page");
    await artifacts.write(chatId, "unused.md", "");
    server = new ArtifactServer(
      page,
      (id) => artifacts.read(id),
      () => {},
    );
    await server.start(0);
  });
  afterEach(() => server.stop());

  test("serves the newest version, and only repeats it when it changed", async () => {
    const { id } = await artifacts.write(chatId, "page.html", "<p>hi</p>");
    const data = await fetch(`${server.link(id)}/data`);
    expect(await data.json()).toMatchObject({ name: "page.html", content: "<p>hi</p>" });
    const etag = data.headers.get("ETag")!;
    const check = () => fetch(`${server.link(id)}/data`, { headers: { "If-None-Match": etag } });
    expect((await check()).status).toBe(304);
    await artifacts.write(chatId, "page.html", "<p>bye</p>");
    expect(await (await check()).json()).toMatchObject({ content: "<p>bye</p>" });
  });

  test("keeps web pages made by the model apart", async () => {
    const { id } = await artifacts.write(chatId, "page.html", "<script>1</script>");
    const raw = await fetch(`${server.link(id)}/raw`);
    expect(raw.headers.get("Content-Type")).toContain("text/html");
    const policy = raw.headers.get("Content-Security-Policy")!;
    expect(policy).toMatch(/^sandbox allow-scripts/);
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).toContain("default-src 'none'");
    const saved = await fetch(`${server.link(id)}/download`);
    expect(saved.headers.get("Content-Disposition")).toContain("page.html");
  });

  test("refuses other host names, and files that are not its own", async () => {
    const { id } = await artifacts.write(chatId, "a.md", "secret");
    const url = new URL(server.link(id));
    const status = await new Promise((resolve) =>
      get({ port: url.port, path: `${url.pathname}/data`, headers: { Host: "evil.test" } }, (r) =>
        resolve(r.resume().statusCode),
      ),
    );
    expect(status).toBe(403);
    for (const path of ["/", "/assets/..%2f..%2fa.js", "/assets/missing.js", `${url.pathname}x`]) {
      expect((await fetch(new URL(path, url))).status).toBe(404);
    }
  });
});

describe("the Cloudflare Worker", () => {
  /** Just enough of Cloudflare to run the Worker here. */
  function pretendCloudflare() {
    const objects = new Map<string, ArtifactObject>();
    const env = {
      TOKEN: "secret",
      ASSETS: { fetch: () => Promise.resolve(new Response("the page")) },
      ARTIFACTS: {
        idFromName: (name: string) => name,
        get: (id: unknown) => {
          const key = id as string;
          if (!objects.has(key)) {
            const saved = new Map<string, StoredArtifact>();
            const storage = {
              get: (name: string) => Promise.resolve(saved.get(name)),
              put: (name: string, value: StoredArtifact) =>
                Promise.resolve(void saved.set(name, value)),
              deleteAll: () => Promise.resolve(saved.clear()),
            };
            objects.set(key, new ArtifactObject({ storage }));
          }
          const object = objects.get(key)!;
          return {
            fetch: (url: string, init?: RequestInit) => object.fetch(new Request(url, init)),
          };
        },
      },
    };
    return (url: string | URL, init?: RequestInit) => worker.fetch(new Request(url, init), env);
  }

  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const artifact = { name: "a.md", content: "hello", version: "1" };

  test("the app can publish, update, and remove, and anyone can read", async () => {
    const request = pretendCloudflare();
    vi.stubGlobal("fetch", request);
    const app = new CloudflareCloud({ url: "https://files.example.workers.dev", token: "secret" });
    const read = async (): Promise<unknown> => (await request(`${app.link(id)}/data`)).json();
    await app.upload(id, artifact);
    expect(await read()).toEqual(artifact);
    await app.upload(id, { ...artifact, content: "bye", version: "2" });
    expect(await read()).toMatchObject({ content: "bye" });
    expect(await (await request(app.link(id))).text()).toBe("the page");
    await app.remove(id);
    expect((await request(`${app.link(id)}/data`)).status).toBe(404);
  });

  test("nobody else can change anything", async () => {
    const request = pretendCloudflare();
    const url = `https://files.example.workers.dev/a/${id}`;
    const body = JSON.stringify(artifact);
    for (const Authorization of ["", "Bearer ", "Bearer wrong"]) {
      const init = { method: "PUT", body, headers: { Authorization } };
      expect((await request(url, init)).status).toBe(401);
      expect((await request(url, { method: "DELETE", headers: { Authorization } })).status).toBe(
        401,
      );
    }
    const headers = { Authorization: "Bearer secret" };
    expect((await request(url, { method: "PUT", body: "{}", headers })).status).toBe(400);
    const big = JSON.stringify({ ...artifact, content: "x".repeat(1_000_001) });
    expect((await request(url, { method: "PUT", body: big, headers })).status).toBe(413);
    expect((await request(`${url}/data`)).status).toBe(404);
  });
});
