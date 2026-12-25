import type { WorkMode } from "@shared/types";
import { setWork, useProject, useStore } from "../store";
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

/** How the open chat works on its project. Only there if it has one. */
export default function WorkBar() {
  const folder = useProject();
  const work = useStore(
    ({ chats, chatId, newWork }) => chats.find(({ id }) => id === chatId)?.work ?? newWork,
  );
  if (!folder) return null;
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
