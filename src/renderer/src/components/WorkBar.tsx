import type { WorkMode } from "@shared/types";
import { Bug, ClipboardList, Hammer, Hand, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { setWork, useProject, useStore } from "../store";
import { Choices } from "./SettingControls";

interface Choice<Value> {
  value: Value;
  label: string;
  title: string;
  icon: ReactNode;
}

export const MODES: Choice<WorkMode>[] = [
  {
    value: "plan",
    label: "Plan",
    title: "Only looks at the project, and writes a plan.",
    icon: <ClipboardList size={14} />,
  },
  {
    value: "build",
    label: "Build",
    title: "Changes files and runs commands.",
    icon: <Hammer size={14} />,
  },
  {
    value: "debug",
    label: "Debug",
    title: "Runs something that shows the problem before it changes any file.",
    icon: <Bug size={14} />,
  },
];

/** In an ordinary chat, files are the chat's own, so only commands are asked about. */
const approvals = (inProject: boolean): Choice<"ask" | "auto">[] => [
  {
    value: "ask",
    label: "Ask",
    title: inProject ? "Asks before every change and every command." : "Asks before every command.",
    icon: <Hand size={14} />,
  },
  {
    value: "auto",
    label: "Auto",
    title: "Goes ahead, and stops at commands that may be destructive or that it can’t judge.",
    icon: <Zap size={14} />,
  },
];

/** How much the open chat may do by itself. */
export default function WorkBar() {
  const folder = useProject();
  const work = useStore(
    ({ chats, chatId, newWork }) => chats.find(({ id }) => id === chatId)?.work ?? newWork,
  );
  return (
    <>
      {folder && (
        <Choices
          label="Mode"
          small
          value={work.mode}
          choices={MODES}
          onChange={(mode) => void setWork({ ...work, mode })}
        />
      )}
      <Choices
        label="Approvals"
        small
        value={work.auto ? "auto" : "ask"}
        choices={approvals(folder !== null)}
        onChange={(value) => void setWork({ ...work, auto: value === "auto" })}
      />
    </>
  );
}
