import type { ArtifactData } from "@shared/artifact-pages";
import { extension } from "@shared/artifact-pages";
import { Check, Copy, Download } from "lucide-react";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Streamdown } from "streamdown";
import { plugins, preprocess, remarkPlugins, SHIKI_THEMES } from "../renderer/src/markdown";
import { followTheme } from "../renderer/src/theme";
import "../renderer/src/styles.css";
import "./viewer.css";

/** Checking a public link counts toward Cloudflare's free daily limit. */
const CHECK_EVERY_MS = location.hostname === "127.0.0.1" ? 1000 : 5000;

const base = location.pathname.replace(/\/$/, "");

/** The newest version, or null if there is no such artifact. */
function useArtifact(): ArtifactData | null | undefined {
  const [artifact, setArtifact] = useState<ArtifactData | null>();
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const check = async () => {
      if (!document.hidden) {
        try {
          const response = await fetch(`${base}/data`, { cache: "no-cache" });
          if (response.ok) {
            const latest = (await response.json()) as ArtifactData;
            setArtifact((shown) => (shown?.version === latest.version ? shown : latest));
          } else if (response.status === 404) {
            setArtifact(null);
          }
        } catch {
          // The app was closed, or there is no connection. Keep what is shown.
        }
      }
      if (!stopped) timer = window.setTimeout(() => void check(), CHECK_EVERY_MS);
    };
    const checkNow = () => {
      if (document.hidden) return;
      clearTimeout(timer);
      void check();
    };
    void check();
    document.addEventListener("visibilitychange", checkNow);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkNow);
    };
  }, []);
  return artifact;
}

function Viewer() {
  const artifact = useArtifact();
  useEffect(() => {
    if (artifact) document.title = artifact.name;
  }, [artifact]);

  if (artifact === undefined) return null;
  if (artifact === null) {
    return (
      <main className="flex h-full items-center justify-center p-6 text-center text-ink-2">
        This artifact does not exist. It may have been deleted.
      </main>
    );
  }
  return (
    <div className="flex h-full flex-col bg-surface text-ink">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-4">
        <h1 className="min-w-0 flex-1 truncate text-[13px] font-medium">{artifact.name}</h1>
        <CopyButton text={artifact.content} />
        <a
          href={`${base}/download`}
          aria-label="Download"
          title="Download"
          className={headerButton}
        >
          <Download size={15} />
        </a>
      </header>
      <main className="min-h-0 flex-1 overflow-auto">
        <Content artifact={artifact} />
      </main>
    </div>
  );
}

const headerButton =
  "flex size-8 items-center justify-center rounded-[8px] text-ink-3 hover:bg-hover hover:text-ink";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      type="button"
      aria-label="Copy contents"
      title="Copy contents"
      onClick={() => void copy()}
      className={headerButton}
    >
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

function Content({ artifact: { name, content, version } }: { artifact: ArtifactData }) {
  const type = extension(name);
  const raw = `${base}/raw?version=${encodeURIComponent(version)}`;
  if (type === "html" || type === "htm") {
    // The server's policy for this address keeps its scripts apart from us.
    return <iframe title={name} src={raw} className="block size-full bg-white" />;
  }
  if (type === "svg") {
    return <img src={raw} alt={name} className="mx-auto max-h-full max-w-full bg-white p-6" />;
  }
  const isMarkdown = type === "md" || type === "markdown";
  return (
    <div className={isMarkdown ? "document" : "source"}>
      <Streamdown
        className="answer"
        mode="static"
        plugins={plugins}
        remarkPlugins={remarkPlugins}
        components={{
          img: ({ alt }) => <span className="text-ink-3">[Image: {alt || "no description"}]</span>,
        }}
        shikiTheme={[...SHIKI_THEMES]}
        controls={{ code: isMarkdown, table: false }}
        codeBlockMaxHeight={0}
        tableMaxHeight={0}
        linkSafety={{ enabled: false }}
        lineNumbers={false}
      >
        {isMarkdown ? preprocess(content) : asCodeBlock(content, type)}
      </Streamdown>
    </div>
  );
}

/** Uses a longer fence than any inside the file, so that it cannot end early. */
function asCodeBlock(content: string, language: string): string {
  const longest = Math.max(2, ...[...content.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${content}\n${fence}`;
}

followTheme();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Viewer />
  </StrictMode>,
);
