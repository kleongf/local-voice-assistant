import {
  escapeCurrencyDollars,
  normalizeMathDelimiters,
  type StreamdownTextComponents,
  StreamdownTextPrimitive,
} from "@assistant-ui/react-streamdown";
import { code } from "@streamdown/code";
import { createMathPlugin } from "@streamdown/math";
import type { Nodes, Root } from "mdast";
import { defaultRemarkPlugins } from "streamdown";

const plugins = { code, math: createMathPlugin({ singleDollarTextMath: true }) };

/**
 * A model that writes a <div> tag outside of code means to show it, so HTML
 * becomes ordinary text. Only line breaks keep working, because models use
 * them inside tables.
 */
const remarkPlugins = [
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

const components: StreamdownTextComponents = {
  // The app never loads anything from the internet, so show what the picture
  // was meant to be.
  img: ({ alt }) => <span className="text-ink-3">[Image: {alt || "no description"}]</span>,
};

/** Models write math as \( \), \[ \], $x$, or $$x$$, and also write prices. */
const preprocess = (text: string) => escapeCurrencyDollars(normalizeMathDelimiters(text));

/** The text of the message it is placed in. */
export default function Markdown() {
  return (
    <StreamdownTextPrimitive
      containerClassName="answer"
      plugins={plugins}
      remarkPlugins={remarkPlugins}
      components={components}
      preprocess={preprocess}
      shikiTheme={["github-light-default", "github-dark-default"]}
      controls={{ code: true, table: false }}
      linkSafety={{ enabled: false }}
      lineNumbers={false}
      defer
    />
  );
}
