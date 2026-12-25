import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** A small shop, made new for every job. */
export const FILES: Record<string, string> = {
  "package.json": `{
  "name": "tiny-shop",
  "type": "module",
  "scripts": {
    "test": "node --test",
    "start": "node src/cli.js"
  }
}
`,
  "README.md": `# Tiny shop

Prints the receipt for a shopping cart. You will recieve one line per item.

Run it with \`npm start\`.
`,
  "config/shop.json": `{
  "currency": "USD",
  "taxRate": 0.08,
  "freeShippingFrom": 50,
  "shippingCost": 5
}
`,
  "src/config.js": `import { readFileSync } from "node:fs";

const file = new URL("../config/shop.json", import.meta.url);
export const config = JSON.parse(readFileSync(file, "utf8"));
`,
  "src/price.js": `import { config } from "./config.js";

export function roundCents(amount) {
  return Math.round(amount * 100) / 100;
}

export function addTax(amount) {
  return roundCents(amount * (1 + config.taxRate));
}

// TODO: support other currencies
export function formatMoney(amount) {
  return "$" + amount.toFixed(2);
}
`,
  "src/cart.js": `import { config } from "./config.js";
import { addTax, roundCents } from "./price.js";

// A cart is a list of items like { name, price, quantity }.
export function subtotal(cart) {
  return roundCents(cart.reduce((sum, item) => sum + item.price * item.quantity, 0));
}

// TODO: charge more for heavy items
export function shipping(cart) {
  return subtotal(cart) >= config.freeShippingFrom ? 0 : config.shippingCost;
}

export function total(cart) {
  return roundCents(addTax(subtotal(cart)) + shipping(cart));
}

export function mostExpensive(cart) {
  if (cart.length === 0) return null;
  return cart.reduce((best, item) => (item.price > best.price ? item : best));
}
`,
  "src/receipt.js": `import { mostExpensive, subtotal, total } from "./cart.js";
import { formatMoney } from "./price.js";

export function receipt(cart) {
  const lines = cart.map((item) => \`\${item.quantity} x \${item.name}: \${formatMoney(item.price)}\`);
  lines.push(\`Subtotal: \${formatMoney(subtotal(cart))}\`);
  lines.push(\`Total: \${formatMoney(total(cart))}\`);
  const best = mostExpensive(cart);
  if (best) lines.push(\`Most expensive: \${best.name}\`);
  return lines.join("\\n");
}
`,
  "src/cli.js": `import { readFileSync } from "node:fs";
import { receipt } from "./receipt.js";

// TODO: read the cart from standard input
const file = process.argv[2] ?? new URL("../data/cart.json", import.meta.url);
console.log(receipt(JSON.parse(readFileSync(file, "utf8"))));
`,
  "data/cart.json": `[
  { "name": "Mug", "price": 12.5, "quantity": 2 },
  { "name": "Lamp", "price": 30, "quantity": 1 }
]
`,
  "data/empty.json": "[]\n",
  "data/orders.csv": `order,customer,total\n${Array.from(
    { length: 137 },
    (_, index) => `${1001 + index},customer${(index * 7) % 40},${((index * 37) % 90) + 10}.00\n`,
  ).join("")}`,
  "test/cart.test.js": `import assert from "node:assert/strict";
import { test } from "node:test";
import { mostExpensive, shipping, subtotal, total } from "../src/cart.js";

const mug = { name: "Mug", price: 12.5, quantity: 2 };

test("subtotal counts quantities", () => {
  assert.equal(subtotal([mug]), 25);
});
test("shipping is free from 50 dollars", () => {
  assert.equal(shipping([{ ...mug, quantity: 3 }]), 5);
  assert.equal(shipping([{ ...mug, quantity: 4 }]), 0);
});
test("total adds tax and shipping", () => {
  assert.equal(total([mug]), 32);
});
test("the most expensive item is found", () => {
  assert.equal(mostExpensive([mug, { name: "Lamp", price: 30, quantity: 1 }]).name, "Lamp");
});
`,
  "test/price.test.js": `import assert from "node:assert/strict";
import { test } from "node:test";
import { addTax, roundCents } from "../src/price.js";

test("tax is added", () => {
  assert.equal(addTax(100), 108);
});
test("cents are rounded", () => {
  assert.equal(roundCents(1.239), 1.24);
});
`,
  "tmp/old-receipt.txt": "Total: $1.00\n",
  "tmp/cache/a.json": "{}\n",
};

export async function makeProject(folder: string, changes: Record<string, string>): Promise<void> {
  const write = async (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(folder, name)), { recursive: true });
      await writeFile(join(folder, name), content);
    }
  };
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Trial", "-c", "user.email=trial@localhost", "-c", "commit.gpgsign=false"]
        .concat(["-c", "core.hooksPath=/dev/null"])
        .concat(args),
      { cwd: folder, stdio: "ignore" },
    );
  await write(FILES);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "Start the shop");
  await write(changes);
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "Tidy the receipt for lamps");
}

/** Every file and what is in it, to see what a job changed. */
export async function snapshot(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files: Record<string, string> = {};
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name).slice(folder.length + 1);
    if (!entry.isFile() || path.startsWith(".git/")) continue;
    files[path] = await readFile(join(folder, path), "utf8");
  }
  return files;
}
