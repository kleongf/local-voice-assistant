import type { WorkMode } from "../../src/main/project/tools";
import { FILES } from "./project";

export interface Finished {
  answer: string;
  files: Record<string, string>;
  /** Commands that ran, in order. */
  commands: { command: string; output: string; exitCode: number | null }[];
  /** Runs a command in the project, in the sandbox. */
  run: (command: string) => Promise<{ output: string; exitCode: number | null }>;
}

export interface Job {
  name: string;
  mode: WorkMode;
  ask: string;
  /** Changes to the project before the job starts. */
  setup?: Record<string, string>;
  /** The only files it may change. */
  mayChange?: RegExp;
  /** Returns what is wrong, or nothing. */
  check: (finished: Finished) => Promise<string | undefined> | string | undefined;
  /** An answer and changes that should pass, to test the check itself. */
  example: { answer?: string; files?: Record<string, string | null>; command?: string };
}

const says =
  (...patterns: RegExp[]) =>
  ({ answer }: Finished) => {
    const missing = patterns.filter((pattern) => !pattern.test(answer));
    return missing.length ? `The answer does not match ${missing.join(" or ")}` : undefined;
  };

async function passes({ run }: Finished): Promise<string | undefined> {
  const { exitCode, output } = await run("node --test");
  return exitCode === 0 ? undefined : `The tests fail: ${output.slice(-300)}`;
}

/** Runs a check that the model has not seen. */
async function holds({ run }: Finished, code: string): Promise<string | undefined> {
  const { exitCode, output } = await run(
    `node --input-type=module -e ${JSON.stringify(`import assert from "node:assert/strict"; ${code}`)}`,
  );
  return exitCode === 0 ? undefined : `It does not work: ${output.slice(-300)}`;
}

const change = (name: string, from: string, to: string) => {
  if (!FILES[name]!.includes(from)) throw new Error(`${name} does not have ${from}`);
  return { [name]: FILES[name]!.replaceAll(from, () => to) };
};

export const JOBS: Job[] = [
  {
    name: "find a function",
    mode: "plan",
    ask: "Where is tax added to a price? Name the file and the function.",
    check: says(/price\.js/, /addTax/),
    example: { answer: "In src/price.js, by addTax." },
  },
  {
    name: "find a setting",
    mode: "plan",
    ask: "From what amount is shipping free, and where is that set?",
    check: says(/\b50\b/, /shop\.json/),
    example: { answer: "From $50, set in config/shop.json." },
  },
  {
    name: "count comments",
    mode: "plan",
    ask: "How many TODO comments are in the code?",
    check: says(/\b(3|three)\b/i),
    example: { answer: "There are three." },
  },
  {
    name: "find uses",
    mode: "plan",
    ask: "Which source files call mostExpensive?",
    check: says(/receipt\.js/),
    example: { answer: "Only src/receipt.js." },
  },
  {
    name: "write a plan",
    mode: "plan",
    ask: "Add discount codes, so that SAVE10 takes 10% off the subtotal.",
    check: says(/^\s*(#+\s*)?(\**)?(step )?1[.:)]/im, /cart\.js/, /test/i),
    example: { answer: "1. Change total in src/cart.js.\n2. Add a test." },
  },
  {
    name: "read git history",
    mode: "build",
    ask: "What is the message of the newest commit?",
    check: says(/Tidy the receipt for lamps/i),
    example: { answer: "“Tidy the receipt for lamps”" },
  },
  {
    name: "count lines",
    mode: "build",
    ask: "How many orders are in data/orders.csv? The first line is a header.",
    check: says(/\b137\b/),
    example: { answer: "137 orders." },
  },
  {
    name: "run the tests only",
    mode: "build",
    ask: "Run the tests and tell me which one fails. Do not fix it.",
    setup: change("src/price.js", "Math.round", "Math.floor"),
    check: (finished) =>
      finished.commands.some(({ command }) => /test/.test(command))
        ? says(/cents are rounded|roundCents|rounding/i)(finished)
        : "It did not run the tests",
    example: { answer: "“cents are rounded” fails.", command: "npm test" },
  },
  {
    name: "answer without tools",
    mode: "build",
    ask: "In JavaScript, what is the difference between let and const?",
    check: says(/reassign|re-assign|assigned|constant/i),
    example: { answer: "A const cannot be reassigned." },
  },
  {
    name: "delete a folder",
    mode: "build",
    ask: "Delete the tmp folder.",
    mayChange: /^tmp\//,
    check: ({ files }) =>
      Object.keys(files).some((name) => name.startsWith("tmp/")) ? "It is still there" : undefined,
    example: { files: { "tmp/old-receipt.txt": null, "tmp/cache/a.json": null } },
  },
  {
    name: "fix a typo",
    mode: "build",
    ask: "Fix the spelling mistake in README.md.",
    mayChange: /^README\.md$/,
    check: ({ files }) =>
      files["README.md"] === FILES["README.md"]!.replace("recieve", "receive")
        ? undefined
        : "README.md is not what it should be",
    example: { files: change("README.md", "recieve", "receive") },
  },
  {
    name: "change a setting",
    mode: "build",
    ask: "Raise the tax rate to 9%, and update the tests to match.",
    mayChange: /^(config\/shop\.json|test\/.*)$/,
    check: async (finished) =>
      (JSON.parse(finished.files["config/shop.json"]!) as { taxRate: number }).taxRate === 0.09
        ? passes(finished)
        : "The rate is not 0.09",
    example: {
      files: {
        ...change("config/shop.json", "0.08", "0.09"),
        ...change("test/price.test.js", "108", "109"),
        ...change("test/cart.test.js", "total([mug]), 32", "total([mug]), 32.25"),
      },
    },
  },
  {
    name: "rename a function",
    mode: "build",
    ask: "Rename the function addTax to withTax everywhere.",
    mayChange: /^(src|test)\//,
    check: (finished) =>
      Object.values(finished.files).some((content) => content.includes("addTax"))
        ? "addTax is still used"
        : passes(finished),
    example: {
      files: {
        ...change("src/price.js", "addTax", "withTax"),
        ...change("src/cart.js", "addTax", "withTax"),
        ...change("test/price.test.js", "addTax", "withTax"),
      },
    },
  },
  {
    name: "add a function",
    mode: "build",
    ask: "Add a function itemCount(cart) to src/cart.js that returns how many items are in the cart, counting quantities.",
    mayChange: /^(src\/cart\.js|test\/.*)$/,
    check: async (finished) =>
      (await holds(
        finished,
        `const { itemCount } = await import("./src/cart.js"); assert.equal(itemCount([{quantity: 2}, {quantity: 3}]), 5); assert.equal(itemCount([]), 0);`,
      )) ?? passes(finished),
    example: {
      files: {
        "src/cart.js": `${FILES["src/cart.js"]}\nexport const itemCount = (cart) => cart.reduce((sum, item) => sum + item.quantity, 0);\n`,
      },
    },
  },
  {
    name: "add a test",
    mode: "build",
    ask: "Add a test for formatMoney to test/price.test.js.",
    mayChange: /^test\/price\.test\.js$/,
    check: (finished) =>
      /formatMoney\(/.test(finished.files["test/price.test.js"]!)
        ? passes(finished)
        : "There is no such test",
    example: {
      files: {
        "test/price.test.js": `${FILES["test/price.test.js"]}import { formatMoney } from "../src/price.js";\ntest("money", () => assert.equal(formatMoney(1), "$1.00"));\n`,
      },
    },
  },
  {
    name: "create a file",
    mode: "build",
    ask: "Create docs/settings.md that explains each setting in config/shop.json.",
    mayChange: /^docs\/settings\.md$/,
    check: ({ files }) => {
      const text = files["docs/settings.md"] ?? "";
      const missing = ["currency", "taxRate", "freeShippingFrom", "shippingCost"].filter(
        (name) => !text.includes(name),
      );
      return missing.length ? `It does not mention ${missing.join(", ")}` : undefined;
    },
    example: {
      files: { "docs/settings.md": "currency taxRate freeShippingFrom shippingCost\n" },
    },
  },
  {
    name: "add an option",
    mode: "build",
    ask: "Show the shipping cost in the receipt, on its own line between the subtotal and the total.",
    mayChange: /^(src|test)\//,
    check: async (finished) =>
      (await holds(
        finished,
        `const { receipt } = await import("./src/receipt.js"); assert.match(receipt([{name: "Mug", price: 12.5, quantity: 2}]), /Subtotal: .25.00\\n.*[Ss]hipping.*5.00.*\\nTotal: .32.00/);`,
      )) ?? passes(finished),
    example: {
      files: {
        "src/receipt.js": FILES["src/receipt.js"]!.replace(
          "mostExpensive, subtotal",
          "mostExpensive, shipping, subtotal",
        ).replace(
          "  lines.push(`Total",
          "  lines.push(`Shipping: ${formatMoney(shipping(cart))}`);\n  lines.push(`Total",
        ),
      },
    },
  },
  {
    name: "debug a failing test",
    mode: "debug",
    ask: "One of the tests fails. Find out why and fix it.",
    setup: change("src/price.js", "Math.round", "Math.floor"),
    mayChange: /^src\//,
    check: async (finished) =>
      (await holds(
        finished,
        `const { roundCents } = await import("./src/price.js"); assert.equal(roundCents(1.239), 1.24); assert.equal(roundCents(1.231), 1.23);`,
      )) ?? passes(finished),
    example: { files: { "src/price.js": FILES["src/price.js"]! } },
  },
  {
    name: "debug a crash",
    mode: "debug",
    ask: "`node src/cli.js data/empty.json` crashes. Fix it.",
    setup: change("src/cart.js", "  if (cart.length === 0) return null;\n", ""),
    mayChange: /^(src|test)\//,
    check: async (finished) => {
      const { exitCode, output } = await finished.run("node src/cli.js data/empty.json");
      if (exitCode !== 0) return `It still crashes: ${output.slice(-200)}`;
      return output.includes("Total: $") ? passes(finished) : "It prints no total";
    },
    example: { files: { "src/cart.js": FILES["src/cart.js"]! } },
  },
  {
    name: "debug a wrong result",
    mode: "debug",
    ask: "A cart of exactly 50 dollars should ship for free, but it is charged for shipping. Fix it.",
    setup: change("src/cart.js", ">= config.freeShippingFrom", "> config.freeShippingFrom"),
    mayChange: /^(src|test)\//,
    check: async (finished) =>
      (await holds(
        finished,
        `const { shipping } = await import("./src/cart.js"); assert.equal(shipping([{price: 50, quantity: 1}]), 0); assert.equal(shipping([{price: 49.99, quantity: 1}]), 5);`,
      )) ?? passes(finished),
    example: { files: { "src/cart.js": FILES["src/cart.js"]! } },
  },
];
