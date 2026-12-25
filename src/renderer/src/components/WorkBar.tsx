import type { WorkMode } from "@shared/types";
import { FolderCode } from "lucide-react";
import { setWork, useProject, useStore, workInFolder } from "../store";
import { Choices } from "./SettingControls";

export const MODES: { value: WorkMode; label: string; title: string }[] = [
  { value: "plan", label: "Plan", title: "Only looks at the project, and writes a plan." },
  { value: "build", label: "Build", title: "Changes files and runs commands." },
  {
    value: "debug",
    label: "Debug",
    title: "Runs something that shows the problem before it changes any file.",
  },
];

const APPROVALS = [
  { value: "ask", label: "Ask for edits", title: "Asks before every change and every command." },
  {
    value: "auto",
    label: "Auto",
    title: "Goes ahead, and stops at commands that may be destructive or that it can’t judge.",
  },
] as const;

/** How the open chat works on its project, or the way to give it one. */
export default function WorkBar() {
  const folder = useProject();
  const work = useStore(
    ({ chats, chatId, newWork }) => chats.find(({ id }) => id === chatId)?.work ?? newWork,
  );
  if (!folder) {
    return (
      <button
        type="button"
        title="Lets this chat read and change the files of a project, and run commands in it"
        onClick={() => void workInFolder()}
        className="flex h-7 items-center gap-1.5 self-start rounded-[8px] px-2 text-[12px] font-medium text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
      >
        <FolderCode size={14} />
        Work in a folder
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Choices
        label="Mode"
        value={work.mode}
        choices={MODES}
        onChange={(mode) => void setWork({ ...work, mode })}
      />
      <Choices
        label="Approvals"
        value={work.auto ? "auto" : "ask"}
        choices={[...APPROVALS]}
        onChange={(value) => void setWork({ ...work, auto: value === "auto" })}
      />
    </div>
  );
}
