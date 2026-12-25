import type {
  AnswerOptions,
  Chat,
  ChatWithMessages,
  FileUse,
  Message,
  NewMessage,
  ToolStep,
  Workspace,
} from "@shared/types";
import { fitsWhole } from "@shared/files";
import type { Artifacts } from "./artifacts";
import {
  COMPACT_FROM,
  HISTORY_TOKENS,
  MAX_SUMMARY_TOKENS,
  MAX_TOOL_ROUNDS,
  SAVE_EVERY_MS,
  SHOW_EVERY_MS,
  SHOW_READING_FROM_TOKENS,
  SYSTEM_PROMPT,
} from "./config";
import { type CompactPlan, planCompacting, summaryFrom } from "./compact";
import { filesForQuestion, promptedBy } from "./context";
import type { ChatStore } from "./db";
import {
  type AnswerEvents,
  buildPrompt,
  type ChatServer,
  cleanTitle,
  MODEL_STOPPED,
  type PromptMessage,
  roundPrompt,
  streamAnswer,
  titleFromMessage,
  type TokensUsed,
} from "./llm";
import { runTool, TOOLS } from "./tools";

interface Job {
  chatId: string;
  message: Message;
  options: AnswerOptions;
  abort: AbortController;
}

interface Events {
  onMessage: (message: Message) => void;
  onChats: (chats: Chat[]) => void;
  onWorkspaces: (workspaces: Workspace[]) => void;
  /** Summarizing has started or ended in this chat. */
  onContext: (chatId: string) => void;
  log: (line: string) => void;
}

/**
 * Answers messages one at a time. Two answers at once would each be slower
 * and use more memory, so a message sent meanwhile waits its turn.
 */
export class Assistant {
  private readonly jobs: Job[] = [];
  private working = false;
  private closed = false;
  private background: AbortController | null = null;
  /** The user asked for this chat to be compacted. */
  private toCompact: string | null = null;
  /** The chat that is being compacted right now. */
  compacting: string | null = null;
  /** The chat that is being read again, now that it is shorter. */
  private rereading: string | null = null;

  constructor(
    private readonly store: ChatStore,
    private readonly artifacts: Artifacts,
    private readonly getServer: (signal: AbortSignal) => Promise<ChatServer>,
    private readonly events: Events,
  ) {}

  send(chatId: string | null, message: NewMessage, options: AnswerOptions): ChatWithMessages {
    const content = message.text.trim();
    if (!content) throw new Error("The message is empty.");
    if (chatId) this.requireIdle(chatId);
    const id = chatId ?? this.store.createChat(titleFromMessage(content), message.workspaceId).id;
    this.store.addMessage(id, "user", content, "done", message.fileIds);
    this.store.saveDraft(id, "");
    this.store.addUsage({ messages: 1 });
    return this.enqueue(id, options);
  }

  answerAgain(chatId: string, options: AnswerOptions): ChatWithMessages {
    this.requireIdle(chatId);
    const last = this.store.getMessages(chatId).at(-1);
    if (last?.role === "assistant") this.store.deleteMessage(last.id);
    return this.enqueue(chatId, options);
  }

  private requireIdle(chatId: string): void {
    const chat = this.store.getChat(chatId);
    if (!chat) throw new Error("That chat no longer exists.");
    if (chat.busy) throw new Error("This chat is still being answered.");
  }

  private enqueue(chatId: string, options: AnswerOptions): ChatWithMessages {
    const message = this.store.addMessage(chatId, "assistant", "", "waiting");
    this.jobs.push({ chatId, message, options, abort: new AbortController() });
    // An answer matters more than a title that is still being written. But it
    // needs what is being read of its own chat, which would be lost.
    if (this.rereading !== chatId) this.background?.abort();
    this.chatsChanged();
    void this.work();
    return { chat: this.store.getChat(chatId)!, messages: this.store.getMessages(chatId) };
  }

  stop(chatId: string): void {
    if (this.rereading === chatId) this.background?.abort();
    for (const job of this.jobs) if (job.chatId === chatId) job.abort.abort();
    // A waiting job is not being watched yet, so finish it here.
    for (const job of [...this.jobs]) {
      if (job.chatId === chatId && job.message.status === "waiting" && job !== this.jobs[0]) {
        this.jobs.splice(this.jobs.indexOf(job), 1);
        this.finish(job, "stopped");
      }
    }
  }

  delete(chatId: string): void {
    this.stop(chatId);
    if (this.compacting === chatId) this.background?.abort();
    this.store.deleteChat(chatId);
    void this.artifacts.sync();
    this.chatsChanged();
  }

  /** Stop everything and save what has been written so far. */
  close(): void {
    this.closed = true;
    this.background?.abort();
    for (const job of this.jobs) {
      job.abort.abort();
      job.message.status = "stopped";
      this.store.saveMessage(job.message);
    }
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    while (!this.closed) {
      const job = this.jobs[0];
      if (job) {
        const isFirstAnswer = await this.answer(job);
        this.jobs.shift();
        if (isFirstAnswer && this.jobs.length === 0) await this.suggestTitle(job);
        if (job.message.status === "done" && this.jobs.length === 0 && !this.closed) {
          await this.compactInBackground(job.chatId, COMPACT_FROM);
        }
      } else if (this.toCompact) {
        const chatId = this.toCompact;
        this.toCompact = null;
        await this.compactInBackground(chatId);
      } else {
        break;
      }
    }
    this.working = false;
  }

  /** Summarize the older messages of a chat because the user asked to. */
  compact(chatId: string): void {
    this.requireIdle(chatId);
    if (!this.planCompacting(chatId)) throw new Error("There is not enough to summarize yet.");
    this.toCompact = chatId;
    void this.work();
  }

  private planCompacting(chatId: string): CompactPlan | null {
    return planCompacting(promptedBy(this.store, chatId), this.store.getHistory(chatId));
  }

  /**
   * Compact a chat that has at least this many tokens, while nobody waits for
   * it. The model still remembers the chat, so it only has to write.
   */
  private async compactInBackground(chatId: string, from = 0): Promise<void> {
    if (!this.store.getChat(chatId)) return;
    const plan = this.planCompacting(chatId);
    if (!plan || plan.used < from) return;
    const compacted = await this.whileCompacting(chatId, plan, () =>
      this.inBackground(plan.messages, {
        tools: TOOLS,
        maxTokens: MAX_SUMMARY_TOKENS,
        timeout: 180_000,
      }),
    );
    if (!compacted || this.jobs.length > 0 || this.closed) return;
    // Read the shorter chat now, so that the next answer starts quickly.
    const history = this.store.getHistory(chatId);
    const lastQuestion = history.findLastIndex(({ role }) => role === "user");
    const { system, earlier } = promptedBy(this.store, chatId);
    const { messages } = buildPrompt(
      system,
      history.slice(0, lastQuestion + 1),
      HISTORY_TOKENS,
      earlier,
    );
    this.rereading = chatId;
    await this.inBackground(messages, {
      tools: TOOLS,
      maxTokens: 1,
      timeout: 120_000,
      onReading: (done, total) => {
        const next = this.jobs[0];
        if (next?.chatId !== chatId) return;
        next.message.reading = done / total;
        this.events.onMessage({ ...next.message });
      },
    });
    this.rereading = null;
  }

  /** Returns true if there is a new summary. */
  private async whileCompacting(
    chatId: string,
    { through, partial }: CompactPlan,
    write: () => Promise<string>,
  ): Promise<boolean> {
    this.compacting = chatId;
    this.events.onContext(chatId);
    try {
      const text = summaryFrom(await write());
      if (!text || this.closed) return false;
      this.store.saveSummary(chatId, { text, through, partial });
      return true;
    } finally {
      this.compacting = null;
      this.events.onContext(chatId);
    }
  }

  /** Compact a chat because the next answer does not fit any more. */
  private async compactForAnswer(job: Job, server: ChatServer): Promise<boolean> {
    const { message, abort, chatId } = job;
    const history = this.store.getHistory(chatId).filter(({ id }) => id !== message.id);
    const question = history.pop()!;
    const plan = planCompacting(promptedBy(this.store, chatId), history, question);
    if (!plan) return false;
    message.compacting = true;
    this.events.onMessage({ ...message });
    try {
      return await this.whileCompacting(chatId, plan, async () => {
        let text = "";
        await streamAnswer(
          server,
          plan.messages,
          {
            thinking: false,
            tools: TOOLS,
            maxTokens: MAX_SUMMARY_TOKENS,
            signal: abort.signal,
          },
          {
            onDelta: ({ content }) => (text += content),
            onUsage: (used) => this.countUsage(used),
          },
        );
        return text;
      });
    } catch (error) {
      if (abort.signal.aborted || error instanceof TypeError) throw error;
      // Without a summary, the oldest messages are left out instead.
      this.events.log(`[compact] ${String(error)}`);
      return false;
    } finally {
      delete message.compacting;
    }
  }

  private countUsage(used: TokensUsed): void {
    if (!this.closed && (used.read || used.written)) this.store.addUsage({ ...used });
  }

  /** Returns true if this was a chat's first complete answer. */
  private async answer(job: Job): Promise<boolean> {
    const { message, options, abort } = job;
    delete message.reading;
    let lastShown = 0;
    let lastSaved = 0;
    try {
      const server = await this.getServer(abort.signal);
      abort.signal.throwIfAborted();
      let prompt = this.buildPrompt(job);
      if (prompt.trimmed && (await this.compactForAnswer(job, server))) {
        abort.signal.throwIfAborted();
        prompt = this.buildPrompt(job);
      }
      message.trimmed = prompt.trimmed || prompt.partial;
      message.sources = prompt.sources;
      message.status = "streaming";
      this.save(message);
      for (let round = 0; ; round++) {
        const contentBefore = message.content.length;
        const thinkingBefore = message.thinking.length;
        const thoughtMs = message.thinkingMs;
        let thinkingSince = 0;
        // Nothing has been written since the last tool call.
        let newPart = true;
        const { cutOff, calls } = await streamAnswer(
          server,
          prompt.messages,
          { thinking: options.thinking, tools: TOOLS, signal: abort.signal },
          {
            onReading: (done, total) => {
              if (total < SHOW_READING_FROM_TOKENS) return;
              message.reading = done / total;
              this.events.onMessage({ ...message });
            },
            onUsage: (used) => this.countUsage(used),
            onWriting: (tokens) => {
              message.writing = tokens;
              if (Date.now() - lastShown < SHOW_EVERY_MS) return;
              lastShown = Date.now();
              this.events.onMessage({ ...message });
            },
            onDelta: (delta) => {
              const now = Date.now();
              delete message.reading;
              delete message.writing;
              if (delta.thinking) {
                thinkingSince ||= now;
                message.thinking += delta.thinking;
                message.thinkingMs = thoughtMs + now - thinkingSince;
              }
              // The model starts its answer with blank lines after thinking.
              const content = newPart ? delta.content.trimStart() : delta.content;
              if (content) {
                if (newPart && message.content) message.content += "\n\n";
                message.content += content;
                newPart = false;
              }
              if (now - lastSaved >= SAVE_EVERY_MS) {
                lastSaved = now;
                this.save(message);
              } else if (now - lastShown >= SHOW_EVERY_MS) {
                this.events.onMessage({ ...message });
              } else {
                return;
              }
              lastShown = now;
            },
          },
        );
        delete message.writing;
        if (cutOff) {
          message.error = "This answer reached the length limit, so it may be incomplete.";
        }
        if (calls.length === 0) break;

        message.content = message.content.trimEnd();
        const at = message.content.length;
        const steps: ToolStep[] = [];
        for (const call of calls) {
          abort.signal.throwIfAborted();
          const result = await runTool(this.artifacts, job.chatId, call);
          if (this.closed) return false;
          steps.push({ ...call, ...result, at, round });
          message.steps = [...message.steps, steps.at(-1)!];
          this.save(message);
        }
        if (cutOff) break;
        if (round + 1 >= MAX_TOOL_ROUNDS) {
          message.error = "The model kept using tools without finishing, so it was stopped.";
          break;
        }
        prompt.messages.push(
          ...roundPrompt(
            message.content.slice(contentBefore).trim(),
            steps,
            message.thinking.slice(thinkingBefore).trim(),
          ),
        );
        if (message.thinking.length > thinkingBefore) message.thinking += "\n\n";
      }
      this.finish(job, "done");
      return prompt.isFirst && message.content !== "";
    } catch (error) {
      if (this.closed) return false;
      if (abort.signal.aborted) {
        this.finish(job, "stopped");
      } else {
        this.events.log(`[answer] ${String(error)}`);
        message.error =
          // This is how fetch reports a lost connection.
          error instanceof TypeError ? MODEL_STOPPED : (error as Error).message;
        this.finish(job, "error");
      }
      return false;
    }
  }

  /** Collects what the model reads, and picks passages from files for it. */
  private buildPrompt(job: Job): {
    messages: PromptMessage[];
    trimmed: boolean;
    partial: boolean;
    sources: FileUse[];
    isFirst: boolean;
  } {
    const { store } = this;
    const { workspace, system, earlier, partial } = promptedBy(store, job.chatId);
    const saved = store.getMessages(job.chatId).filter(({ id }) => id !== job.message.id);
    const question = saved.at(-1)!;
    const whole = fitsWhole(workspace?.files ?? []);
    const shared = (workspace?.files ?? [])
      .filter(({ id }) => whole.has(id))
      .map(({ name }): FileUse => ({ name, part: false }));
    const others = [
      ...saved.slice(0, -1).flatMap(({ files }) => files),
      ...(workspace?.files ?? []).filter(({ id }) => !whole.has(id)),
    ];

    // When answering again, the files are chosen again too.
    const history = store.getHistory(job.chatId).filter(({ id }) => id !== job.message.id);
    const newest = history.at(-1)!;
    newest.content = question.content;
    let prompt = buildPrompt(system, history, HISTORY_TOKENS, earlier);
    let sources: FileUse[] = [];
    // The files can push old messages out, along with passages that were in
    // them. In that case, choose once more, knowing what is really left.
    for (let attempt = 0; attempt < 2; attempt++) {
      const before = prompt.messages.length;
      const seen = prompt.messages.map(({ content }) => content).join("\n");
      const files = filesForQuestion(store, {
        text: question.content,
        attached: question.files,
        others,
        seen: seen.replace(newest.content, () => ""),
      });
      newest.content = files.context ? `${files.context}\n\n${question.content}` : question.content;
      store.saveContext(question.id, files.context);
      sources = [...shared, ...files.uses];
      prompt = buildPrompt(system, history, HISTORY_TOKENS, earlier);
      if (prompt.messages.length === before) break;
    }
    return { ...prompt, partial, sources, isFirst: saved.length === 1 };
  }

  private save(message: Message): void {
    this.store.saveMessage(message);
    this.events.onMessage({ ...message });
  }

  private finish(job: Job, status: Message["status"]): void {
    job.message.status = status;
    delete job.message.reading;
    delete job.message.writing;
    job.message.content = job.message.content.trimEnd();
    this.save(job.message);
    this.chatsChanged();
  }

  private async suggestTitle(job: Job): Promise<void> {
    const [question] = this.store.getMessages(job.chatId);
    if (!question || job.abort.signal.aborted) return;
    // The first words of the message stay as the title if this fails.
    const text = await this.inBackground(
      [
        {
          role: "user",
          content:
            "Write a title of two to six words for a chat that starts with the message below. " +
            "Reply with the title only, in the language of the message.\n\n" +
            question.content.slice(0, 400),
        },
      ],
      { maxTokens: 24 },
    );
    const title = cleanTitle(text);
    if (title && !this.closed) {
      this.store.suggestTitle(job.chatId, title);
      this.chatsChanged();
    }
  }

  /**
   * Have the model read the system prompt and its tools, which it then remembers. Otherwise
   * the first answer after a launch takes several seconds longer to start.
   */
  async warmUp(): Promise<void> {
    if (this.jobs.length > 0) return;
    await this.inBackground(
      [...buildPrompt(SYSTEM_PROMPT, []).messages, { role: "user", content: "Hi" }],
      // Opening the app is not using it.
      { maxTokens: 1, tools: TOOLS, counts: false },
    );
  }

  /** Ask for something that can be dropped as soon as a real message comes. */
  private async inBackground(
    messages: PromptMessage[],
    {
      maxTokens,
      tools,
      timeout = 20_000,
      counts = true,
      onReading,
    }: {
      maxTokens: number;
      tools?: object[];
      timeout?: number;
      counts?: boolean;
      onReading?: AnswerEvents["onReading"];
    },
  ): Promise<string> {
    const abort = (this.background = new AbortController());
    const timer = setTimeout(() => abort.abort(), timeout);
    let text = "";
    try {
      await streamAnswer(
        await this.getServer(abort.signal),
        messages,
        { thinking: false, tools, maxTokens, signal: abort.signal },
        {
          onReading,
          onDelta: ({ content }) => (text += content),
          onUsage: (used) => counts && this.countUsage(used),
        },
      );
      return text;
    } catch (error) {
      this.events.log(`[background] ${String(error)}`);
      return "";
    } finally {
      clearTimeout(timer);
      if (this.background === abort) this.background = null;
    }
  }

  workspacesChanged(): void {
    this.events.onWorkspaces(this.store.listWorkspaces());
  }

  chatsChanged(): void {
    this.events.onChats(this.store.listChats());
  }
}
