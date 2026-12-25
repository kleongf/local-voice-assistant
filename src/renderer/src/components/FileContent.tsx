import { extension } from "@shared/artifact-pages";
import { Streamdown } from "streamdown";
import { plugins, preprocess, remarkPlugins, SHIKI_THEMES } from "../markdown";

export const isMarkdown = (name: string) => ["md", "markdown"].includes(extension(name));

interface Props {
  name: string;
  content: string;
  /** Leave out the buttons on the file's own code, for a page that has its own. */
  plain?: boolean;
}

/** The text of a file: Markdown is formatted, and anything else is shown as code. */
export default function FileContent({ name, content, plain = false }: Props) {
  const formatted = isMarkdown(name);
  return (
    <Streamdown
      className="answer"
      mode="static"
      plugins={plugins}
      remarkPlugins={remarkPlugins}
      components={{
        img: ({ alt }) => <span className="text-ink-3">[Image: {alt || "no description"}]</span>,
      }}
      shikiTheme={[...SHIKI_THEMES]}
      controls={{ code: formatted || !plain, table: false }}
      codeBlockMaxHeight={0}
      tableMaxHeight={0}
      linkSafety={{ enabled: false }}
      lineNumbers={false}
    >
      {formatted ? preprocess(content) : asCodeBlock(content, extension(name))}
    </Streamdown>
  );
}

/** Uses a longer fence than any inside the file, so that it cannot end early. */
function asCodeBlock(content: string, language: string): string {
  const longest = Math.max(2, ...[...content.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${content}\n${fence}`;
}
