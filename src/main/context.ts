import type { ContextUse, FileInfo, FileUse, Workspace } from "@shared/types";
import { fitsWhole } from "@shared/files";
import { planCompacting } from "./compact";
import {
  COMPACT_FROM,
  HISTORY_TOKENS,
  QUESTION_FILE_TOKENS,
  SEARCH_TOKENS,
  SYSTEM_PROMPT,
} from "./config";
import type { ChatStore, Passage } from "./db";
import { buildPrompt, type Earlier, estimateTokens, promptTokens, recapOf } from "./llm";
import { searchWords } from "./passages";
import { PROJECT_PROMPT } from "./project/modes";
import { PROJECT_TOOLS } from "./project/tools";
import { quotesFrom, type Said } from "./quotes";
import { TOOLS } from "./tools";

const label = (name: string) => name.replace(/[<>"\s]+/g, " ").trim();

function wrap(name: string, text: string, excerpts = false): string {
  const kind = excerpts ? ' showing="excerpts only"' : "";
  return `<file name="${label(name)}"${kind}>\n${text.trim()}\n</file>`;
}

const basePrompt = (workspace: Workspace | null) =>
  workspace?.folder ? PROJECT_PROMPT : SYSTEM_PROMPT;

/**
 * The model would otherwise take its newest reading for the present. Once a day,
 * this makes it read an open chat again. It comes last, so that it changes the
 * start of the prompt as late as possible.
 */
export function todayLine(now = new Date()): string {
  const today = now.toLocaleDateString("en-US", { dateStyle: "full" });
  return `Today is ${today}. What you learned in training is older, so “latest” and “next” mean as of today.`;
}

/** A chat works on a project, or makes files of its own, but not both. */
const toolsFor = (workspace: Workspace | null) => (workspace?.folder ? PROJECT_TOOLS : TOOLS);

/**
 * The instructions every chat starts with. A workspace adds its own, and as
 * many of its files as are short enough. This stays the same from one question
 * to the next on the same day, so the model only has to read it once.
 */
export function buildSystemPrompt(store: ChatStore, workspace: Workspace | null): string {
  if (!workspace) return `${SYSTEM_PROMPT}\n\n${todayLine()}`;
  const parts = [basePrompt(workspace)];
  const instructions = workspace.instructions.trim();
  if (instructions) {
    parts.push(`The user wrote this for every chat in the workspace “${workspace.name}”:`);
    parts.push(instructions);
  }
  const whole = fitsWhole(workspace.files);
  const included = workspace.files.filter(({ id }) => whole.has(id));
  if (included.length) {
    parts.push("The user shared these files with every chat in this workspace, as reference:");
    parts.push(...included.map(({ id, name }) => wrap(name, store.getFileText(id))));
  }
  const searched = workspace.files.filter(({ id }) => !whole.has(id));
  if (searched.length) {
    const names = searched.map(({ name }) => `“${label(name)}”`).join(", ");
    parts.push(
      `The workspace also has files that are too long to include: ${names}. ` +
        "Excerpts that match a question come with it. If they do not hold the answer, say so.",
    );
  }
  parts.push(todayLine());
  return parts.join("\n\n");
}

/** Everything in a chat's prompt except its messages. */
export interface Prompted {
  workspace: Workspace | null;
  system: string;
  tools: object[];
  earlier: Earlier;
  /** All that the user wrote, to quote from. */
  said: Said[];
  /** Even the summary misses the oldest messages. */
  partial: boolean;
}

export function promptedBy(store: ChatStore, chatId: string): Prompted {
  const { workspaceId } = store.getChat(chatId)!;
  const workspace = workspaceId === null ? null : store.getWorkspace(workspaceId);
  const summary = store.getSummary(chatId);
  const said = store.getSaid(chatId);
  return {
    workspace,
    system: buildSystemPrompt(store, workspace),
    tools: toolsFor(workspace),
    earlier: {
      fileNames: store.listArtifacts(chatId).map(({ name }) => name),
      summary: summary?.text,
      quotes: summary ? quotesFrom(said, summary.through) : [],
    },
    said,
    partial: summary?.partial ?? false,
  };
}

/** What fills the model's context, for the window to show. */
export function contextUse(
  store: ChatStore,
  chatId: string | null,
  workspaceId: string | null,
): Omit<ContextUse, "compacting"> {
  const chat = chatId === null ? null : store.getChat(chatId);
  const newIn = workspaceId === null ? null : store.getWorkspace(workspaceId);
  const prompted = chat
    ? promptedBy(store, chat.id)
    : {
        workspace: newIn,
        system: buildSystemPrompt(store, newIn),
        tools: toolsFor(newIn),
        earlier: {},
        said: [],
        partial: false,
      };
  const history = chat ? store.getHistory(chat.id) : [];
  const { system, earlier } = prompted;
  const { messages, kept } = buildPrompt(system, history, HISTORY_TOKENS, earlier, prompted.tools);
  const tools = estimateTokens(JSON.stringify(prompted.tools));
  const base = estimateTokens(`${basePrompt(prompted.workspace)}\n\n${todayLine()}`);
  const used = promptTokens(messages) + tools;
  const instructions = base + tools;
  const workspace = estimateTokens(system) - base;
  const summarized = estimateTokens(messages[0]!.content) - estimateTokens(system);
  const { quotes = [] } = earlier;
  const quoted =
    estimateTokens(recapOf(earlier)) - estimateTokens(recapOf({ ...earlier, quotes: [] }));
  const summary = summarized - quoted;
  const keptIds = new Set(kept);
  const files = history
    .filter((message) => keptIds.has(message))
    .reduce((sum, { fromFiles }) => sum + fromFiles, 0);
  const saved = chat && store.getSummary(chat.id);
  return {
    used,
    limit: HISTORY_TOKENS,
    compactFrom: COMPACT_FROM,
    parts: [
      { kind: "instructions", tokens: instructions },
      { kind: "workspace", tokens: workspace },
      { kind: "summary", tokens: summary },
      { kind: "quotes", tokens: quoted },
      { kind: "files", tokens: files },
      { kind: "messages", tokens: used - instructions - workspace - summarized - files },
    ],
    summary: saved ? saved.text : null,
    quotes,
    summarizedBefore: saved ? (history[0]?.id ?? null) : null,
    canCompact: planCompacting(prompted, history) !== null,
  };
}

export interface QuestionFiles {
  /** What to put in front of the question, or nothing. */
  context: string;
  uses: FileUse[];
}

interface Question {
  text: string;
  /** Files sent with this very message. */
  attached: FileInfo[];
  /** Files from earlier in the chat, and long ones from the workspace. */
  others: FileInfo[];
  /** Everything the model will see anyway, so that nothing is repeated. */
  seen: string;
}

/**
 * Choose what the model gets to read for one question. Short attached files go
 * in whole. Long files are searched for the question's words, because reading
 * them from start to end would take minutes.
 */
export function filesForQuestion(store: ChatStore, question: Question): QuestionFiles {
  const { attached, others, seen } = question;
  let budget = attached.length ? QUESTION_FILE_TOKENS : SEARCH_TOKENS;

  const whole = new Set<string>();
  for (const file of [...attached].sort((a, b) => a.tokens - b.tokens)) {
    if (file.tokens > budget) break;
    budget -= file.tokens;
    whole.add(file.id);
  }

  const long = attached.filter(({ id }) => !whole.has(id));
  const text = question.text.toLowerCase();
  const named = others.filter(({ name }) => {
    const base = name.toLowerCase().replace(/\.[^.]+$/, "");
    return base.length > 2 && text.includes(base);
  });
  const chosen = new Map<string, Passage[]>();
  const chosenIds = new Set<number>();
  const choose = (passage: Passage): void => {
    const size = estimateTokens(passage.text);
    if (size > budget || chosenIds.has(passage.id) || seen.includes(passage.text.trim())) return;
    budget -= size;
    chosenIds.add(passage.id);
    chosen.set(passage.fileId, [...(chosen.get(passage.fileId) ?? []), passage]);
  };

  // The start of a file usually says what it is.
  const wanted = [...long, ...named];
  for (const { id } of wanted) store.getPassages(id, 1).forEach(choose);
  const searchable = [...long, ...others].map(({ id }) => id);
  const matches = store.searchPassages(searchable, searchWords(question.text));
  matches.forEach(choose);
  // Nothing to go by, as in "summarize this", so read on from the start.
  const matched = new Set(matches.map(({ fileId }) => fileId));
  const unmatched = wanted.filter(({ id }) => !matched.has(id));
  const openings = unmatched.map(({ id }) => store.getPassages(id, 20));
  for (let index = 1; index < 20; index++) {
    for (const passages of openings) if (passages[index]) choose(passages[index]!);
  }

  const parts: string[] = [];
  const uses: FileUse[] = [];
  for (const file of [...attached, ...others]) {
    const passages = chosen.get(file.id);
    if (whole.has(file.id)) {
      parts.push(wrap(file.name, store.getFileText(file.id)));
      uses.push({ name: file.name, part: false });
    } else if (passages) {
      passages.sort((a, b) => a.position - b.position);
      const pieces = passages.map((passage, index) => {
        const follows = index > 0 && passages[index - 1]!.position === passage.position - 1;
        return `${index > 0 && !follows ? "\n[…]\n" : ""}${passage.text}`;
      });
      parts.push(wrap(file.name, pieces.join(""), true));
      uses.push({ name: file.name, part: true });
    } else if (long.includes(file)) {
      // Several long files at once can use up the room.
      parts.push(`(There was no room for the file “${label(file.name)}”.)`);
    }
  }
  return { context: parts.join("\n\n"), uses };
}
