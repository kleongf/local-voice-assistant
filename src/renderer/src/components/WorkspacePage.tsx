import { fitsWhole, MAX_INSTRUCTIONS } from "@shared/files";
import type { FileInfo, Workspace } from "@shared/types";
import {
  FileText,
  Folder,
  FolderCode,
  LoaderCircle,
  Plus,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fileTone, workspaceTone } from "../colors";
import { addFile, deleteWorkspace, newChat, openChat, showError, useStore } from "../store";
import DeleteDialog, { type Question } from "./DeleteDialog";
import { DropArea, FilePicker } from "./FileInput";
import PageFrame from "./PageFrame";
import Part from "./Part";

const SAVE_AFTER_MS = 500;

const smallButton =
  "flex h-8 items-center gap-1.5 rounded-control px-3 text-[13px] font-medium shadow-btn transition-colors duration-150 hover:bg-hover";

export default function WorkspacePage({ id }: { id: string }) {
  const workspace = useStore((state) => state.workspaces.find((one) => one.id === id));
  // It can be gone for a moment after it was deleted.
  return workspace ? <Page workspace={workspace} /> : null;
}

function Page({ workspace }: { workspace: Workspace }) {
  const workspaces = useStore((state) => state.workspaces);
  const [question, setQuestion] = useState<Question | null>(null);
  return (
    <PageFrame title="Workspace">
      <div className="flex items-center gap-2">
        <span
          style={workspaceTone(workspaces, workspace)}
          className="tone-tile flex size-9 shrink-0 items-center justify-center rounded-card"
        >
          <Folder size={18} />
        </span>
        <NameBox workspace={workspace} />
        <button
          type="button"
          onClick={() => newChat(workspace.id)}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-control bg-accent-fill px-3 text-[13px] font-medium text-on-accent hover:opacity-90"
        >
          <SquarePen size={14} /> New chat here
        </button>
        <button
          type="button"
          aria-label="Delete workspace"
          title="Delete workspace"
          onClick={() =>
            setQuestion({
              title: "Delete this workspace?",
              text: `The instructions and files of “${workspace.name}” will be deleted. Its chats are kept, and go back to the main list. You can’t undo this.`,
              action: () => void deleteWorkspace(workspace.id),
            })
          }
          className="flex size-8 shrink-0 items-center justify-center rounded-[8px] text-ink-3 hover:bg-hover hover:text-red-ink"
        >
          <Trash2 size={15} />
        </button>
      </div>
      <Instructions workspace={workspace} />
      <Project workspace={workspace} />
      <Files workspace={workspace} />
      <Chats workspace={workspace} />
      <DeleteDialog question={question} onClose={() => setQuestion(null)} />
    </PageFrame>
  );
}

function NameBox({ workspace }: { workspace: Workspace }) {
  return (
    <input
      key={workspace.name}
      defaultValue={workspace.name}
      maxLength={100}
      aria-label="Workspace name"
      onBlur={(event) => {
        const name = event.target.value.trim();
        if (!name) event.target.value = workspace.name;
        else if (name !== workspace.name) save(workspace.id, { name });
      }}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      className="min-w-0 flex-1 rounded-[8px] bg-transparent px-2 py-1 text-[22px] font-semibold tracking-[-0.02em] hover:bg-hover focus:bg-field"
    />
  );
}

function save(id: string, changes: { name?: string; instructions?: string }): void {
  window.assistant.updateWorkspace(id, changes).catch(showError);
}

function Instructions({ workspace: { id, instructions } }: { workspace: Workspace }) {
  const [text, setText] = useState(instructions);
  const unsaved = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!unsaved.current) return;
    const timer = setTimeout(() => unsaved.current?.(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [text]);
  // Another page is being opened, so do not wait.
  useEffect(() => () => unsaved.current?.(), []);
  return (
    <Part title="Instructions" about="Every chat in this workspace starts with these.">
      <textarea
        value={text}
        maxLength={MAX_INSTRUCTIONS}
        rows={5}
        aria-label="Instructions"
        placeholder="For example: I’m learning Rust. Explain ownership whenever it matters."
        onChange={({ target: { value } }) => {
          setText(value);
          unsaved.current = () => {
            unsaved.current = null;
            save(id, { instructions: value });
          };
        }}
        onBlur={() => unsaved.current?.()}
        className="block w-full resize-y rounded-card border border-line bg-surface px-3 py-2.5 text-[13.5px] leading-[1.55] outline-none placeholder:text-ink-3 focus:border-line-strong"
      />
    </Part>
  );
}

function Project({ workspace: { id, folder, allowed } }: { workspace: Workspace }) {
  return (
    <Part
      title="Project folder"
      about="Chats here can search it, change its files, and run commands in it."
      action={
        <button
          type="button"
          onClick={() => void window.assistant.chooseFolder(id).catch(showError)}
          className={smallButton}
        >
          <FolderCode size={14} /> {folder ? "Change" : "Choose folder"}
        </button>
      }
    >
      {folder ? (
        <div className="flex h-11 items-center gap-2.5 rounded-card border border-line px-3">
          <FolderCode size={15} className="shrink-0 text-ink-3" />
          <span title={folder} className="min-w-0 flex-1 truncate font-mono text-[12px]">
            {folder}
          </span>
          <button
            type="button"
            aria-label="Stop using this folder"
            title="Stop using this folder. Nothing in it is deleted."
            onClick={() => void window.assistant.removeFolder(id).catch(showError)}
            className="flex size-6 shrink-0 items-center justify-center rounded-[6px] text-ink-3 hover:bg-hover-2 hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <p className="text-[13px] text-ink-3">
          None yet. You approve each change and command, unless you switch a chat to Auto.
        </p>
      )}
      {allowed.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 text-[12.5px] text-ink-3">Commands that run without asking</h3>
          <ul
            aria-label="Commands that run without asking"
            className="divide-y divide-line rounded-card border border-line"
          >
            {allowed.map((command) => (
              <li key={command} className="flex min-h-11 items-center gap-2.5 px-3 py-2">
                <span className="min-w-0 flex-1 font-mono text-[12px] [overflow-wrap:anywhere]">
                  {command}
                </span>
                <button
                  type="button"
                  aria-label={`Ask again before ${command}`}
                  title="Ask again"
                  onClick={() => void window.assistant.forgetCommand(id, command).catch(showError)}
                  className="flex size-6 shrink-0 items-center justify-center rounded-[6px] text-ink-3 hover:bg-hover-2 hover:text-ink"
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Part>
  );
}

function Files({ workspace: { id, files } }: { workspace: Workspace }) {
  const [reading, setReading] = useState<string[]>([]);
  const whole = fitsWhole(files);
  const add = async (chosen: File[]) => {
    setReading((names) => [...names, ...chosen.map(({ name }) => name)]);
    // One after the other keeps them in the order they were chosen.
    for (const file of chosen) {
      await addFile(id, file);
      setReading((names) => names.filter((_, index) => index !== names.indexOf(file.name)));
    }
  };
  return (
    <Part
      title="Files"
      about="Every chat in this workspace can use these."
      action={
        <FilePicker onFiles={(chosen) => void add(chosen)} className={smallButton}>
          <Plus size={14} /> Add files
        </FilePicker>
      }
    >
      <DropArea onFiles={(dropped) => void add(dropped)}>
        {files.length + reading.length === 0 ? (
          <p className="rounded-card border border-dashed border-line-strong px-3 py-6 text-center text-[13px] text-ink-3">
            Drop PDFs, Word documents, or text and code files here.
          </p>
        ) : (
          <ul className="divide-y divide-line rounded-card border border-line">
            {files.map((file) => (
              <FileRow key={file.id} file={file} whole={whole.has(file.id)} />
            ))}
            {reading.map((name, index) => (
              <li
                key={index}
                className="flex h-11 items-center gap-2.5 px-3 text-[13px] text-ink-3"
              >
                <LoaderCircle size={15} className="shrink-0 animate-spin" />
                <span className="truncate">{name}</span>
              </li>
            ))}
          </ul>
        )}
      </DropArea>
    </Part>
  );
}

function FileRow({ file, whole }: { file: FileInfo; whole: boolean }) {
  return (
    <li className="flex h-11 items-center gap-2.5 px-3">
      <FileText size={15} style={fileTone(file.name)} className="tone-ink shrink-0" />
      <span title={file.name} className="min-w-0 flex-1 truncate text-[13px]">
        {file.name}
      </span>
      <span
        title={
          whole
            ? "Short enough for the model to read from start to end in every chat."
            : "Too long to read every time. The model gets the parts that match your question."
        }
        className="shrink-0 text-[12px] text-ink-3"
      >
        {whole ? "Read in full" : "Searched when you ask"}
      </span>
      <button
        type="button"
        aria-label={`Remove ${file.name}`}
        onClick={() => void window.assistant.removeFile(file.id)}
        className="flex size-6 shrink-0 items-center justify-center rounded-[6px] text-ink-3 hover:bg-hover-2 hover:text-ink"
      >
        <X size={14} />
      </button>
    </li>
  );
}

function Chats({ workspace: { id } }: { workspace: Workspace }) {
  const all = useStore((state) => state.chats);
  const chats = all.filter((chat) => chat.workspaceId === id && !chat.archived);
  return (
    <Part title="Chats" about={chats.length ? "Newest first." : "None yet."}>
      <ul className="-mx-2">
        {chats.map((chat) => (
          <li key={chat.id}>
            <button
              type="button"
              onClick={() => void openChat(chat.id)}
              className="flex w-full items-center gap-3 rounded-[8px] px-2 py-2 text-left hover:bg-hover"
            >
              <span className="min-w-0 flex-1 truncate text-[13.5px]">{chat.title}</span>
              <span className="shrink-0 text-[12px] text-ink-3">
                {new Date(chat.updatedAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Part>
  );
}
