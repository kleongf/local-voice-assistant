import type { ToolStep } from "@shared/types";
import { FileText, TriangleAlert } from "lucide-react";
import { fileTone } from "../colors";
import FileContent from "./FileContent";
import { openArtifact, useStore } from "../store";

const DONE: Record<string, string> = {
  write_file: "Saved",
  edit_file: "Changed",
  read_file: "Read",
};

/** What the model did with a tool, and the way to open the file. */
export default function ArtifactCard({ step }: { step: ToolStep }) {
  const artifact = useStore(({ artifacts }) => artifacts.find(({ id }) => id === step.artifactId));
  const open = useStore((state) => state.openArtifactId === step.artifactId);

  if (step.name === "write_file" && !step.failed && step.artifactId === null) {
    const { name, content } = JSON.parse(step.arguments) as { name: string; content: string };
    return (
      <div className="my-2">
        <FileContent name={name} content={content} />
        <p className="mt-1.5 text-[12.5px] text-ink-3">
          Not saved as a file, because “Make a file” was off.
        </p>
      </div>
    );
  }
  if (step.failed || !artifact) {
    return (
      <p className="my-2 flex items-center gap-2 text-[12.5px] text-ink-3">
        <TriangleAlert size={14} className="shrink-0" />
        {step.failed ? "The model used a file tool wrongly." : "This file was deleted."}
      </p>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={open}
      onClick={() => openArtifact(open ? null : artifact.id)}
      className="my-2 flex w-full max-w-90 items-center gap-3 rounded-card bg-surface px-3.5 py-2.5 text-left shadow-btn transition-colors duration-150 hover:bg-hover"
    >
      <span
        style={fileTone(artifact.name)}
        className="tone-tile flex size-8 shrink-0 items-center justify-center rounded-[8px]"
      >
        <FileText size={17} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13.5px] font-medium">{artifact.name}</span>
        <span className="block text-[12px] text-ink-3">
          {DONE[step.name]}
          {artifact.publicUrl && " · Public link"}
        </span>
      </span>
    </button>
  );
}
