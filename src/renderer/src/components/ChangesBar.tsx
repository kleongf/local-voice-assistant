import type { Message } from "@shared/types";
import { FolderOpen, Undo2 } from "lucide-react";
import { useState } from "react";
import { showError, undoChanges, useProject } from "../store";

const SIGNS = { added: "New", changed: "Changed", deleted: "Deleted" };

/** The files an answer changed, and the way to put them back. */
export default function ChangesBar({ message }: { message: Message }) {
  const [working, setWorking] = useState(false);
  const project = useProject();
  const { files, undone } = message.changes!;
  const undo = async () => {
    setWorking(true);
    await undoChanges(message.id);
    setWorking(false);
  };
  return (
    <section
      aria-label="Changed files"
      className="mt-3 flex items-start gap-3 rounded-card border border-line px-3 py-2 text-[12.5px]"
    >
      <ul className="max-h-40 min-w-0 flex-1 overflow-y-auto py-1">
        {files.map(({ path, kind }) => (
          <li key={path} className="flex gap-2">
            <span className="w-14 shrink-0 text-ink-3">{SIGNS[kind]}</span>
            <span className="min-w-0 font-mono text-[12px] [overflow-wrap:anywhere]">{path}</span>
          </li>
        ))}
      </ul>
      {!project ? (
        <button
          type="button"
          onClick={() => void window.assistant.showChatFolder(message.chatId).catch(showError)}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-control px-2.5 font-medium shadow-btn hover:bg-hover"
        >
          <FolderOpen size={13} /> Show in Finder
        </button>
      ) : undone ? (
        <span className="py-1 text-ink-3">Undone</span>
      ) : (
        <button
          type="button"
          disabled={working}
          title="Puts these files back as they were. Git commits stay."
          onClick={() => void undo()}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-control px-2.5 font-medium shadow-btn hover:bg-hover disabled:opacity-50"
        >
          <Undo2 size={13} /> Undo
        </button>
      )}
    </section>
  );
}
