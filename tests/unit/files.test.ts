import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readFileText } from "../../src/main/extract";
import { searchWords, splitIntoPassages } from "../../src/main/passages";

const sample = (name: string) =>
  readFileText(name, new Uint8Array(readFileSync(`tests/files/${name}`)));

describe("readFileText", () => {
  test("reads PDFs, with page numbers", async () => {
    const text = await sample("harbour.pdf");
    expect(text).toMatch(/^\[Page 1\]\nHarbour handbook\n/);
    expect(text).toContain("[Page 2]\nFees\nMooring a sailboat costs 42 crowns per night.");
  });

  test("reads Word documents", async () => {
    expect(await sample("garden.docx")).toContain("Plant the tulips in October.");
  });

  test("reads text in older encodings", async () => {
    const read = (bytes: number[]) => readFileText("a.txt", Uint8Array.from(bytes));
    expect(await read([0x63, 0x61, 0x66, 0xe9])).toBe("café");
    expect(await read([0xff, 0xfe, 0x68, 0, 0x69, 0])).toBe("hi");
    expect(await read([0xef, 0xbb, 0xbf, 0x68, 0x69, 0x0d, 0x0a, 0x68, 0x6f])).toBe("hi\nho");
  });

  test("says what is wrong with a file it cannot use", async () => {
    await expect(sample("scan.pdf")).rejects.toThrow("may be a scan");
    const bytes = (text: string) => new TextEncoder().encode(text);
    await expect(readFileText("a.pdf", bytes("%PDF-1.7 broken"))).rejects.toThrow("damaged");
    await expect(readFileText("a.docx", bytes("not a zip"))).rejects.toThrow("damaged");
    await expect(readFileText("a.txt", bytes(" \n"))).rejects.toThrow("is empty");
    const picture = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]);
    await expect(readFileText("a.png", picture)).rejects.toThrow("can’t be used");
  });
});

test("passages join up to the same text, and never split a character", () => {
  const text = `${"Some words. ".repeat(300)}\n\n${"🎉".repeat(2000)}\n${"x".repeat(1500)}`;
  const passages = splitIntoPassages(text);
  expect(passages.join("")).toBe(text);
  for (const passage of passages) {
    expect(passage.length).toBeLessThanOrEqual(900);
    expect(passage).not.toMatch(/\p{Surrogate}/u);
  }
  expect(splitIntoPassages("")).toEqual([]);
});

test("only the telling words of a question are searched for", () => {
  expect(searchWords("What is the mooring fee, and the Fee for 2 boats?")).toEqual([
    "mooring",
    "fee",
    "2",
    "boats",
  ]);
  expect(searchWords("What is it?")).toEqual([]);
  expect(searchWords("船の料金は？").length).toBeGreaterThan(0);
});
