import {
  type StreamdownTextComponents,
  StreamdownTextPrimitive,
} from "@assistant-ui/react-streamdown";
import { plugins, preprocess, remarkPlugins, SHIKI_THEMES } from "../markdown";

const components: StreamdownTextComponents = {
  // The app never loads anything from the internet, so show what the picture
  // was meant to be.
  img: ({ alt }) => <span className="text-ink-3">[Image: {alt || "no description"}]</span>,
};

/** The text of the message it is placed in. */
export default function Markdown() {
  return (
    <StreamdownTextPrimitive
      containerClassName="answer"
      plugins={plugins}
      remarkPlugins={remarkPlugins}
      components={components}
      preprocess={preprocess}
      shikiTheme={[...SHIKI_THEMES]}
      controls={{ code: true, table: false }}
      linkSafety={{ enabled: false }}
      lineNumbers={false}
      defer
    />
  );
}
