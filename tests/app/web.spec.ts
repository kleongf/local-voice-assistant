import { AxeBuilder } from "@axe-core/playwright";
import { startPretendWeb } from "../fakes/web";
import { type App, expect, test } from "./app";

async function problems({ page }: App): Promise<string[]> {
  await page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page }).setLegacyMode().analyze();
  return violations.flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.html}`));
}

let web: Awaited<ReturnType<typeof startPretendWeb>>;
test.beforeEach(async ({ app }) => {
  web = await startPretendWeb();
  await app.open({ ASSISTANT_SEARCH_URL: web.access.searchUrl });
});
test.afterEach(() => web.close());

const toggle = ({ page }: App) => page.getByRole("button", { name: "Web", exact: true });

test("searches, reads a page, and shows what was sent", async ({ app }, info) => {
  await expect(toggle(app)).toHaveAttribute("aria-pressed", "true");
  await app.send("look up the tides");
  await expect(app.answers.last()).toContainText("I am done.");
  expect(web.requests).toEqual(["/search?q=harbour+tides", "/tides"]);
  await expect(app.page.getByText("Harbour tides · 127.0.0.1")).toBeVisible();
  await expect(app.page.getByText("Read in part")).toBeVisible();
  await app.page.getByRole("button", { name: /Search the web/ }).click();
  await expect(app.page.getByText("Sent to DuckDuckGo: “harbour tides”")).toBeVisible();
  await expect(app.page.getByRole("link", { name: "Free tools" })).toHaveAttribute(
    "href",
    `${web.origin}/evil`,
  );
  expect(await problems(app)).toEqual([]);
  await app.page.screenshot({ path: info.outputPath("web.png") });
  await app.page.emulateMedia({ colorScheme: "dark" });
  expect(await problems(app)).toEqual([]);
});

test("sends nothing while it is off, and stays off", async ({ app }) => {
  await toggle(app).click();
  await app.send("look up the tides");
  await expect(app.page.getByText("Did not work").first()).toBeVisible();
  await expect(app.answers.last()).toContainText("I am done.");
  expect(web.requests).toEqual([]);
  await app.page.reload();
  await expect(toggle(app)).toHaveAttribute("aria-pressed", "false");
});

test("Auto asks before a harmless command after a search", async ({ app }, info) => {
  await app.page.getByRole("radio", { name: "Auto", exact: true }).click();
  await app.send("look it up and list");
  await expect(app.page.getByText(/This chat has text from the web/)).toBeVisible();
  await expect(app.page.getByRole("button", { name: "Always allow" })).toHaveCount(0);
  await app.page.screenshot({ path: info.outputPath("asks.png") });
});
