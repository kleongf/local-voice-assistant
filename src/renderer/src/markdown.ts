import { escapeCurrencyDollars, normalizeMathDelimiters } from "@assistant-ui/react-streamdown";
import { code } from "@streamdown/code";
import { createMathPlugin } from "@streamdown/math";
import type { Nodes, Root } from "mdast";
import { defaultRemarkPlugins } from "streamdown";

/** How Markdown is shown, in answers and in artifacts. */
export const plugins = { code, math: createMathPlugin({ singleDollarTextMath: true }) };

/**
 * A model that writes a <div> tag outside of code means to show it, so HTML
 * becomes ordinary text. Only line breaks keep working, because models use
 * them inside tables.
 */
export const remarkPlugins = [
  ...Object.values(defaultRemarkPlugins),
  () => (tree: Root) => showHtmlAsText(tree),
];

function showHtmlAsText(node: Nodes): void {
  if (!("children" in node)) return;
  node.children.forEach((child, index) => {
    if (child.type !== "html") {
      showHtmlAsText(child);
    } else if (/^<br\s*\/?>$/i.test(child.value)) {
      node.children[index] = { type: "break" };
    } else if (node.type === "root" || node.type === "blockquote" || node.type === "listItem") {
      node.children[index] = {
        type: "paragraph",
        children: [{ type: "text", value: child.value }],
      };
    } else {
      node.children[index] = { type: "text", value: child.value };
    }
  });
}

/** Models write math as \( \), \[ \], $x$, or $$x$$, and also write prices. */
export const preprocess = (text: string) => escapeCurrencyDollars(normalizeMathDelimiters(text));

export const SHIKI_THEMES = ["github-light-default", "github-dark-default"] as const;
