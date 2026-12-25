import type { Chat } from "@shared/types";
import { ArchiveRestore, Trash2 } from "lucide-react";
import { useState } from "react";
import { deleteChat, openChat, useStore } from "../store";
import DeleteDialog, { type Question } from "./DeleteDialog";
import PageFrame from "./PageFrame";

const button =
  "flex size-8 shrink-0 items-center justify-center rounded-[8px] text-ink-3 transition-colors duration-150 hover:bg-hover-2";

export default function ArchivePage() {
  const chats = useStore((state) => state.chats);
  const workspaces = useStore((state) => state.workspaces);
  const [question, setQuestion] = useState<Question | null>(null);
  const archived = chats.filter((chat) => chat.archived);
  return (
    <PageFrame title="Archived chats">
      <div>
        <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Archived chats</h2>
        <p className="mt-1 text-[13px] text-ink-2">
          {archived.length
            ? "Search still finds these. Sending a message in one puts it back in the sidebar."
            : "Nothing here. To archive a chat, open its menu in the sidebar."}
        </p>
      </div>
      {archived.length > 0 && (
        <ul className="flex flex-col divide-y divide-line">
          {archived.map((chat) => (
            <li key={chat.id} className="flex items-center gap-1 py-1.5">
              <button
                type="button"
                onClick={() => void openChat(chat.id)}
                className="min-w-0 flex-1 rounded-[8px] px-2 py-1.5 text-left hover:bg-hover"
              >
                <span className="block truncate text-[13.5px] font-medium">{chat.title}</span>
                <span className="block truncate text-[12px] text-ink-3">
                  {[
                    workspaces.find(({ id }) => id === chat.workspaceId)?.name,
                    new Date(chat.updatedAt).toLocaleDateString(undefined, { dateStyle: "medium" }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
              <button
                type="button"
                aria-label={`Restore ${chat.title}`}
                title="Put back in the sidebar"
                onClick={() => void window.assistant.archiveChat(chat.id, false)}
                className={`${button} hover:text-ink`}
              >
                <ArchiveRestore size={15} />
              </button>
              <button
                type="button"
                aria-label={`Delete ${chat.title}`}
                title="Delete"
                onClick={() => setQuestion(askToDeleteChat(chat))}
                className={`${button} hover:text-red-ink`}
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <DeleteDialog question={question} onClose={() => setQuestion(null)} />
    </PageFrame>
  );
}

function askToDeleteChat(chat: Chat): Question {
  return {
    title: "Delete this chat?",
    text: `“${chat.title}” will be deleted from this Mac. You can’t undo this.`,
    action: () => void deleteChat(chat.id),
  };
}
