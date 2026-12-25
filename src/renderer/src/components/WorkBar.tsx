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

type Approvals = { value: "ask" | "auto"; label: string; title: string }[];

const AUTO: Approvals[number] = {
  value: "auto",
  label: "Auto",
  title: "Goes ahead, and stops at commands that may be destructive or that it can’t judge.",
};
const PROJECT_APPROVALS: Approvals = [
  { value: "ask", label: "Ask for edits", title: "Asks before every change and every command." },
  AUTO,
];
/** Files made in such a chat are its own, so only commands are asked about. */
const CHAT_APPROVALS: Approvals = [
  { value: "ask", label: "Ask first", title: "Asks before every command." },
  AUTO,
];

/** How much the open chat may do by itself, and on what. */
export default function WorkBar() {
  const folder = useProject();
  const work = useStore(
    ({ chats, chatId, newWork }) => chats.find(({ id }) => id === chatId)?.work ?? newWork,
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {folder && (
        <Choices
          label="Mode"
          value={work.mode}
          choices={MODES}
          onChange={(mode) => void setWork({ ...work, mode })}
        />
      )}
      <Choices
        label="Approvals"
        value={work.auto ? "auto" : "ask"}
        choices={folder ? PROJECT_APPROVALS : CHAT_APPROVALS}
        onChange={(value) => void setWork({ ...work, auto: value === "auto" })}
      />
      {!folder && (
        <button
          type="button"
          title="Lets this chat read and change the files of a project, and run commands in it"
          onClick={() => void workInFolder()}
          className="flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[12px] font-medium text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
        >
          <FolderCode size={14} />
          Work in a folder
        </button>
      )}
    </div>
  );
}
