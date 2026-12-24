import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Menu } from "@base-ui/react/menu";
import type { Chat, SearchResult } from "@shared/types";
import clsx from "clsx";
import { Ellipsis, PanelLeft, Pencil, Search, SquarePen, Trash2, X } from "lucide-react";
import { type ReactNode, useDeferredValue, useEffect, useRef, useState } from "react";
import GlideMenu from "../beautiful-ui/GlideMenu";
import { deleteChat, newChat, openChat, useStore } from "../store";

/*
 * Adapted from Beautiful UI's SidebarNav (https://beautifului.dev, MIT License).
 * The layout, sizes, and motion are theirs. The chats, search, menus, and
 * icons are ours.
 */

const EXPANDED_WIDTH = 240;

const iconButton =
  "no-drag flex size-8 shrink-0 items-center justify-center rounded-[8px] text-ink-3 transition-colors duration-150 hover:bg-hover-2 hover:text-ink";

export default function Sidebar({
  collapsed,
  onCollapse,
}: {
  collapsed: boolean;
  onCollapse: (collapsed: boolean) => void;
}) {
  const chats = useStore((state) => state.chats);
  const [query, setQuery] = useState("");
  const results = useSearch(query, chats);
  const [deleting, setDeleting] = useState<Chat | null>(null);

  if (collapsed) {
    return (
      <div className="drag flex w-13 shrink-0 flex-col items-center gap-1 bg-page pt-12">
        <button
          type="button"
          aria-label="Show sidebar"
          className={iconButton}
          onClick={() => onCollapse(false)}
        >
          <PanelLeft size={17} />
        </button>
        <button type="button" aria-label="New chat" className={iconButton} onClick={newChat}>
          <SquarePen size={17} />
        </button>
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
        <button
          type="button"
          aria-label="Hide sidebar"
          className={iconButton}
          onClick={() => onCollapse(true)}
        >
          <PanelLeft size={17} />
        </button>
      </div>

      <GlideGroup>
        <button type="button" data-row onClick={newChat} className={rowClass(false)}>
          <SquarePen size={16} className="mr-2 shrink-0 text-ink-2" />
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
              <ChatRow key={chat.id} chat={chat} snippet={snippet} onDelete={setDeleting} />
            ))}
          </Section>
        ) : (
          groupByDate(chats).map(([title, group]) => (
            <Section key={title} title={title}>
              {group.map((chat) => (
                <ChatRow key={chat.id} chat={chat} onDelete={setDeleting} />
              ))}
            </Section>
          ))
        )}
      </div>
      <DeleteDialog chat={deleting} onClose={() => setDeleting(null)} />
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
    active && "bg-hover-2 group-hover/glide:bg-transparent",
  );
}

function ChatRow({
  chat,
  snippet,
  onDelete,
}: {
  chat: Chat;
  snippet?: string;
  onDelete: (chat: Chat) => void;
}) {
  const active = useStore((state) => state.chatId === chat.id);
  const [renaming, setRenaming] = useState(false);

  if (renaming) return <RenameBox chat={chat} onDone={() => setRenaming(false)} />;

  return (
    <div data-row className={clsx("group/row", rowClass(active))}>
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
            active ? "text-ink" : "text-ink-2",
          )}
        >
          {chat.title}
        </span>
        {snippet && <span className="block truncate text-[12px] text-ink-3">{snippet}</span>}
      </button>
      {chat.busy && (
        <span
          role="img"
          aria-label="Answering"
          className="ml-1 size-2 shrink-0 animate-pulse rounded-full bg-accent group-hover/row:hidden"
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
            <Menu.Popup className="w-40 rounded-card bg-surface p-1 shadow-overlay outline-none">
              <Menu.Item className={menuItem} onClick={() => setRenaming(true)}>
                <Pencil size={14} /> Rename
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

function DeleteDialog({ chat, onClose }: { chat: Chat | null; onClose: () => void }) {
  // Keeps the name on screen while the dialog fades out.
  const [title, setTitle] = useState("");
  if (chat && chat.title !== title) setTitle(chat.title);
  return (
    <AlertDialog.Root open={chat !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/30 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-80 -translate-x-1/2 -translate-y-1/2 rounded-window bg-surface p-5 text-ink shadow-overlay outline-none">
          <AlertDialog.Title className="text-[15px] font-semibold">
            Delete this chat?
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 text-[13px] text-ink-2">
            “{title}” will be deleted from this Mac. You can’t undo this.
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close className="h-8 rounded-control px-3 text-[13px] font-medium shadow-btn hover:bg-hover">
              Cancel
            </AlertDialog.Close>
            <AlertDialog.Close
              onClick={() => chat && void deleteChat(chat.id)}
              className="h-8 rounded-control bg-red-ink px-3 text-[13px] font-medium text-surface hover:opacity-90"
            >
              Delete
            </AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
