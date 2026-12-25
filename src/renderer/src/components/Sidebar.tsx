import { Menu } from "@base-ui/react/menu";
import type { Chat, SearchResult, Workspace } from "@shared/types";
import clsx from "clsx";
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Ellipsis,
  Folder,
  FolderInput,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Settings,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useDeferredValue, useEffect, useRef, useState } from "react";
import GlideMenu from "../beautiful-ui/GlideMenu";
import { workspaceTone } from "../colors";
import { useKeys } from "../shortcuts";
import {
  archiveChat,
  createWorkspace,
  deleteChat,
  moveChat,
  newChat,
  openArchive,
  openChat,
  openWorkspace,
  setSettingsOpen,
  setSidebarOpen,
  useStore,
} from "../store";
import { AvatarSwitch, SidebarAvatar } from "./Avatar";
import { UpdateCard } from "./Updates";
import DeleteDialog, { type Question } from "./DeleteDialog";

/*
 * Adapted from Beautiful UI's SidebarNav (https://beautifului.dev, MIT License).
 * The layout, sizes, and motion are theirs. The chats, search, menus, and
 * icons are ours.
 */

const EXPANDED_WIDTH = 240;

const iconButton =
  "no-drag flex size-8 shrink-0 items-center justify-center rounded-[8px] text-ink-3 transition-colors duration-150 hover:bg-hover-2 hover:text-ink";

export default function Sidebar() {
  const open = useStore((state) => state.sidebarOpen);
  const settingsOpen = useStore((state) => state.settingsOpen);
  const newChatKeys = useKeys("newChat");
  const searchKeys = useKeys("search");
  const sidebarKeys = useKeys("sidebar");
  const settingsKeys = useKeys("settings");
  const chats = useStore((state) => state.chats);
  const [query, setQuery] = useState("");
  const results = useSearch(query, chats);
  const workspaces = useStore((state) => state.workspaces);
  const page = useStore((state) => (state.settingsOpen ? "settings" : state.page));
  const [question, setQuestion] = useState<Question | null>(null);
  const askToDelete = (chat: Chat) =>
    setQuestion({
      title: "Delete this chat?",
      text: `“${chat.title}” will be deleted from this Mac. You can’t undo this.`,
      action: () => void deleteChat(chat.id),
    });
  const current = chats.filter((chat) => !chat.archived);

  if (!open) {
    return (
      <div className="drag flex w-13 shrink-0 flex-col items-center gap-1 bg-page pt-12">
        <button
          type="button"
          aria-label="Show sidebar"
          title={`Show sidebar (${sidebarKeys})`}
          className={iconButton}
          onClick={() => setSidebarOpen(true)}
        >
          <PanelLeft size={17} />
        </button>
        <button
          type="button"
          aria-label="New chat"
          title={`New chat (${newChatKeys})`}
          className={iconButton}
          onClick={() => newChat()}
        >
          <SquarePen size={17} className="text-accent-ink" />
        </button>
        <div className="mt-auto mb-2 flex flex-col items-center gap-1">
          <SidebarAvatar className="h-13 w-13" />
          <button
            type="button"
            aria-label="Settings"
            title={`Settings (${settingsKeys})`}
            aria-pressed={settingsOpen}
            className={iconButton}
            onClick={() => setSettingsOpen(!settingsOpen)}
          >
            <Settings size={17} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <nav
      aria-label="Chats"
      className="flex shrink-0 flex-col bg-page"
      style={{ width: EXPANDED_WIDTH }}
    >
      <div className="drag flex h-13 shrink-0 items-center justify-end px-2">
        <AvatarSwitch className={iconButton} />
        <button
          type="button"
          aria-label="Hide sidebar"
          title={`Hide sidebar (${sidebarKeys})`}
          className={iconButton}
          onClick={() => setSidebarOpen(false)}
        >
          <PanelLeft size={17} />
        </button>
      </div>

      <GlideGroup>
        <button
          type="button"
          data-row
          title={`New chat (${newChatKeys})`}
          onClick={() => newChat()}
          className={rowClass(false)}
        >
          <SquarePen size={16} className="mr-2 shrink-0 text-accent-ink" />
          <span className="text-[13.5px] font-medium text-ink">New chat</span>
        </button>
      </GlideGroup>

      <div className="mx-2 mt-2 flex h-8 shrink-0 items-center rounded-[8px] bg-field px-2 text-ink-3 focus-within:shadow-hairline">
        <Search size={14} className="shrink-0" />
        <input
          type="text"
          role="searchbox"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setQuery("")}
          placeholder="Search chats"
          aria-label="Search chats"
          title={`Search chats (${searchKeys})`}
          className="ml-2 min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-3"
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
            <X size={14} />
          </button>
        )}
      </div>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto pb-3">
        {results ? (
          <Section title={results.length ? "Results" : "No chats found"}>
            {results.map(({ chat, snippet }) => (
              <ChatRow key={chat.id} chat={chat} snippet={snippet} onDelete={askToDelete} />
            ))}
          </Section>
        ) : (
          <>
            <Workspaces workspaces={workspaces} chats={current} onDelete={askToDelete} />
            {groupByDate(current.filter((chat) => !chat.workspaceId)).map(([title, group]) => (
              <Section key={title} title={title}>
                {group.map((chat) => (
                  <ChatRow key={chat.id} chat={chat} onDelete={askToDelete} />
                ))}
              </Section>
            ))}
          </>
        )}
      </div>
      <SidebarAvatar className="mx-auto h-40 w-full" />
      <UpdateCard />
      <div className="shrink-0 border-t border-line py-1.5">
        <GlideGroup>
          {current.length < chats.length && (
            <button
              type="button"
              data-row
              aria-current={page === "archive" ? "page" : undefined}
              onClick={openArchive}
              className={rowClass(page === "archive")}
            >
              <Archive size={15} className="mr-2 shrink-0 text-ink-3" />
              <span className="text-[13px] text-ink-2">Archived chats</span>
            </button>
          )}
          <button
            type="button"
            data-row
            title={`Settings (${settingsKeys})`}
            aria-current={settingsOpen ? "page" : undefined}
            onClick={() => setSettingsOpen(!settingsOpen)}
            className={rowClass(settingsOpen)}
          >
            <Settings size={15} className="mr-2 shrink-0 text-ink-3" />
            <span className="text-[13px] text-ink-2">Settings</span>
          </button>
        </GlideGroup>
      </div>
      <DeleteDialog question={question} onClose={() => setQuestion(null)} />
    </nav>
  );
}

/** Returns null when nothing is being searched for. */
function useSearch(query: string, chats: Chat[]): SearchResult[] | null {
  const wanted = useDeferredValue(query.trim());
  const [results, setResults] = useState<SearchResult[] | null>(null);
  useEffect(() => {
    let current = true;
    void (wanted ? window.assistant.searchChats(wanted.slice(0, 200)) : Promise.resolve(null)).then(
      (found) => current && setResults(found),
    );
    return () => {
      current = false;
    };
    // Searching again when the chats change keeps titles and deletions correct.
  }, [wanted, chats]);
  return wanted ? results : null;
}

function groupByDate(chats: Chat[]): [string, Chat[]][] {
  const today = new Date().setHours(0, 0, 0, 0);
  const daysAgo = (days: number) => new Date(today).setDate(new Date(today).getDate() - days);
  const groups: [string, number, Chat[]][] = [
    ["Today", today, []],
    ["Yesterday", daysAgo(1), []],
    ["Previous 7 days", daysAgo(7), []],
    ["Older", -Infinity, []],
  ];
  for (const chat of chats) groups.find(([, since]) => chat.updatedAt >= since)![2].push(chat);
  return groups.flatMap(([title, , group]) => (group.length ? [[title, group]] : []));
}

function GlideGroup({ children }: { children: ReactNode }) {
  return (
    <GlideMenu
      rowSelector="[data-row]"
      highlightClassName="sidebar-glide-highlight rounded-[8px] bg-hover-2"
      className="group/glide flex flex-col gap-px"
    >
      {children}
    </GlideMenu>
  );
}

const CLOSED = "closed-workspaces";

function Workspaces({
  workspaces,
  chats,
  onDelete,
}: {
  workspaces: Workspace[];
  chats: Chat[];
  onDelete: (chat: Chat) => void;
}) {
  const [closed, setClosed] = useState<string[]>(
    () => JSON.parse(localStorage.getItem(CLOSED) ?? "[]") as string[],
  );
  const openPage = useStore((state) =>
    state.page === "workspace" && !state.settingsOpen ? state.workspaceId : null,
  );
  const toggle = (id: string) => {
    const next = closed.includes(id) ? closed.filter((one) => one !== id) : [...closed, id];
    localStorage.setItem(CLOSED, JSON.stringify(next));
    setClosed(next);
  };
  return (
    <section className="mt-2">
      <div className="flex items-center justify-between pr-3 pb-0.5 pl-4">
        <h2 className="text-[12px] font-medium text-ink-3">Workspaces</h2>
        <button
          type="button"
          aria-label="New workspace"
          title="New workspace"
          onClick={() => void createWorkspace("New workspace")}
          className="flex size-6 items-center justify-center rounded-[6px] text-ink-3 hover:bg-hover-2 hover:text-ink"
        >
          <Plus size={14} />
        </button>
      </div>
      <GlideGroup>
        {workspaces.map((workspace) => {
          const open = !closed.includes(workspace.id);
          const inside = chats.filter((chat) => chat.workspaceId === workspace.id);
          const active = openPage === workspace.id;
          return (
            <Fragment key={workspace.id}>
              <div data-row className={clsx("group/row", rowClass(active))}>
                <button
                  type="button"
                  aria-label={`Chats in ${workspace.name}`}
                  aria-expanded={open}
                  onClick={() => toggle(workspace.id)}
                  style={workspaceTone(workspaces, workspace)}
                  className="tone-ink -ml-1 flex size-6 shrink-0 items-center justify-center"
                >
                  <Folder
                    size={15}
                    fill="currentColor"
                    fillOpacity={0.2}
                    className="group-hover/row:hidden"
                  />
                  <ChevronRight
                    size={14}
                    className={clsx(
                      "hidden transition-transform duration-150 group-hover/row:block",
                      open && "rotate-90",
                    )}
                  />
                </button>
                <button
                  type="button"
                  title={workspace.name}
                  aria-current={active ? "page" : undefined}
                  onClick={() => openWorkspace(workspace.id)}
                  className="ml-1 min-w-0 flex-1 truncate py-1.5 text-left text-[13.5px] font-medium text-ink-2"
                >
                  {workspace.name}
                </button>
                <button
                  type="button"
                  aria-label={`New chat in ${workspace.name}`}
                  title="New chat in this workspace"
                  onClick={() => newChat(workspace.id)}
                  className="ml-1 flex size-6 shrink-0 items-center justify-center rounded-[6px] text-ink-3 opacity-0 group-hover/row:opacity-100 hover:text-ink focus-visible:opacity-100"
                >
                  <Plus size={14} />
                </button>
              </div>
              {open &&
                inside.map((chat) => (
                  <ChatRow key={chat.id} chat={chat} indented onDelete={onDelete} />
                ))}
            </Fragment>
          );
        })}
      </GlideGroup>
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-2">
      <h2 className="px-4 pb-1 text-[12px] font-medium text-ink-3">{title}</h2>
      <GlideGroup>{children}</GlideGroup>
    </section>
  );
}

function rowClass(active: boolean): string {
  return clsx(
    "relative z-10 mx-2 flex min-h-8 items-center rounded-[8px] px-2 text-left",
    active && "bg-accent-tint group-hover/glide:bg-transparent",
  );
}

function ChatRow({
  chat,
  snippet,
  indented = false,
  onDelete,
}: {
  chat: Chat;
  snippet?: string;
  indented?: boolean;
  onDelete: (chat: Chat) => void;
}) {
  const active = useStore((state) => state.chatId === chat.id && !state.settingsOpen);
  const [renaming, setRenaming] = useState(false);

  if (renaming) return <RenameBox chat={chat} onDone={() => setRenaming(false)} />;

  return (
    <div data-row className={clsx("group/row", rowClass(active), indented && "pl-7")}>
      <button
        type="button"
        title={chat.title}
        aria-current={active ? "page" : undefined}
        onClick={() => void openChat(chat.id)}
        onDoubleClick={() => setRenaming(true)}
        className="min-w-0 flex-1 py-1.5 text-left"
      >
        <span
          className={clsx(
            "block truncate text-[13.5px] font-medium",
            active ? "text-accent-ink" : "text-ink-2",
          )}
        >
          {chat.title}
        </span>
        {snippet !== undefined && chat.archived && (
          <span className="block text-[12px] text-ink-3">Archived</span>
        )}
        {snippet && <span className="block truncate text-[12px] text-ink-3">{snippet}</span>}
      </button>
      {chat.busy && (
        <span
          role="img"
          aria-label={chat.asking ? "Waiting for you" : "Answering"}
          title={chat.asking ? "Waiting for you to allow something" : undefined}
          className={clsx(
            "ml-1 size-2 shrink-0 rounded-full group-hover/row:hidden",
            chat.asking ? "bg-accent-2 ring-3 ring-accent-2-tint" : "animate-pulse bg-accent",
          )}
        />
      )}
      <Menu.Root>
        <Menu.Trigger
          aria-label={`Options for ${chat.title}`}
          className="ml-1 flex size-6 shrink-0 items-center justify-center rounded-[6px] text-ink-3 opacity-0 group-hover/row:opacity-100 hover:text-ink focus-visible:opacity-100 data-popup-open:opacity-100"
        >
          <Ellipsis size={15} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="start" sideOffset={4} className="z-50">
            <Menu.Popup className="w-48 rounded-card bg-surface p-1 shadow-overlay outline-none">
              <Menu.Item className={menuItem} onClick={() => setRenaming(true)}>
                <Pencil size={14} /> Rename
              </Menu.Item>
              <MoveMenu chat={chat} />
              <Menu.Item
                className={menuItem}
                onClick={() =>
                  void (chat.archived
                    ? window.assistant.archiveChat(chat.id, false)
                    : archiveChat(chat.id))
                }
              >
                {chat.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                {chat.archived ? "Restore" : "Archive"}
              </Menu.Item>
              <Menu.Item className={clsx(menuItem, "text-red-ink")} onClick={() => onDelete(chat)}>
                <Trash2 size={14} /> Delete
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

function MoveMenu({ chat }: { chat: Chat }) {
  const workspaces = useStore((state) => state.workspaces);
  const places = [
    ...workspaces.map(({ id, name }): [string | null, string] => [id, name]),
    [null, "No workspace"] as [null, string],
  ].filter(([id]) => id !== chat.workspaceId);
  if (!places.length) return null;
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className={menuItem}>
        <FolderInput size={14} /> Move to
        <ChevronRight size={14} className="ml-auto text-ink-3" />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} alignOffset={-4} className="z-50">
          <Menu.Popup className="max-h-80 w-48 overflow-y-auto rounded-card bg-surface p-1 shadow-overlay outline-none">
            {places.map(([id, name]) => (
              <Menu.Item key={id} className={menuItem} onClick={() => void moveChat(chat.id, id)}>
                <span className="truncate">{name}</span>
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}

const menuItem =
  "flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-2 text-[13px] outline-none data-highlighted:bg-hover-2";

function RenameBox({ chat, onDone }: { chat: Chat; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    // The menu gives focus back to its button as it closes, so go after it.
    const timer = setTimeout(() => input.current?.select(), 30);
    return () => clearTimeout(timer);
  }, []);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const title = input.current?.value.trim() ?? "";
    if (save && title && title !== chat.title) void window.assistant.renameChat(chat.id, title);
    onDone();
  };
  return (
    <div data-row className={rowClass(false)}>
      <input
        ref={input}
        defaultValue={chat.title}
        maxLength={100}
        aria-label="Chat name"
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") finish(true);
          if (event.key === "Escape") finish(false);
        }}
        className="h-7 min-w-0 flex-1 rounded-[6px] bg-surface px-1.5 text-[13.5px] text-ink shadow-btn"
      />
    </div>
  );
}
