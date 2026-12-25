import type { Artifact } from "@shared/types";
import { paletteOf } from "@shared/settings";
import { ExternalLink, FolderOpen, Link, X } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { useSettings } from "../settings";
import { openArtifact, showError, useStore } from "../store";

/** The open artifact, beside the chat. Its page keeps itself up to date. */
export default function ArtifactPanel() {
  const artifact = useStore(({ artifacts, openArtifactId }) =>
    artifacts.find(({ id }) => id === openArtifactId),
  );
  const { hue, hue2, tint } = paletteOf(useSettings());
  if (!artifact) return null;
  return (
    <aside
      aria-label={`Artifact ${artifact.name}`}
      className="flex min-w-0 flex-1 flex-col border-l border-line bg-surface max-[900px]:absolute max-[900px]:inset-0 max-[900px]:z-20"
    >
      <div className="drag flex h-13 shrink-0 items-center justify-end gap-1 px-3">
        <PanelButton
          label={artifact.publicUrl ? "Copy public link" : "Copy link for this computer"}
          onClick={() => void copyLink(artifact)}
        >
          <Link size={15} />
        </PanelButton>
        <PanelButton label="Open in browser" onClick={() => window.open(artifact.url)}>
          <ExternalLink size={15} />
        </PanelButton>
        <PanelButton
          label="Show in folder"
          onClick={() => void window.assistant.showArtifactInFolder(artifact.id)}
        >
          <FolderOpen size={15} />
        </PanelButton>
        <PanelButton label="Close artifact" onClick={() => openArtifact(null)}>
          <X size={16} />
        </PanelButton>
      </div>
      <iframe
        key={artifact.id}
        title={artifact.name}
        src={`${artifact.url}#hue=${hue}&hue-2=${hue2}&tint=${tint}`}
        allow="clipboard-write"
        className="min-h-0 w-full flex-1 border-t border-line"
      />
    </aside>
  );
}

async function copyLink({ url, publicUrl }: Artifact): Promise<void> {
  try {
    await navigator.clipboard.writeText(publicUrl ?? url);
    toast(publicUrl ? "Public link copied" : "Link copied. It works on this computer only.");
  } catch (error) {
    showError(error);
  }
}

function PanelButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded-[8px] text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink"
    >
      {children}
    </button>
  );
}
