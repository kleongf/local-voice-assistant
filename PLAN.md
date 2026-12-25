# Implementation plan

**Status, 2026-12-24:** all five milestones are built. The packaged app passes every automatic check on Kevin's Mac, with the real models. What is left is under [Milestones](#milestones).

## What we are building

A Mac desktop app built with Electron: a sidebar of saved chats, the open conversation, a text box, and a mic button. You type or speak a question, and a local model streams back a formatted answer. After first-time setup and the model download, it works with no internet connection.

**Version 1 is done when:**

- The mic button works both ways: click to start and click to stop, or hold and release.
- The transcript lands in the text box, where you can fix it before sending.
- Answers stream, with highlighted code, copy buttons, tables, and rendered equations.
- You can stop an answer midway, and turn thinking on or off.
- You can keep many chats, switch between them, and search, rename, and delete them. They are still there after a restart.
- It opens like any other Mac app, and quitting leaves nothing running.

**Not in version 1:** spoken replies, wake words, image input, running code, facts remembered from one chat to another, and distribution to other people.

## Target Mac

- **Apple Silicon MacBook Air.** MLX, the framework used here, targets that hardware.
- **16 GB of memory,** confirmed by Kevin. Milestone 1 measured both sizes of Qwen3.5 on it, together with Parakeet and Kevin's usual apps:

  | Check | Limit | 4B | 9B |
  |---|---|---|---|
  | New swap written | at most 1 GB | 0.21 GB | **7.42 GB** |
  | Memory for both models | at most 11 GB | 4.94 GB | 9.04 GB |
  | Answer speed | at least 8 tokens/s | 25.1 | 14.7 |
  | First transcription | at most 2 s | 0.59 s | **2.10 s** |
  | First word, about 6,000 tokens of chat | not limited | 34 s | 67 s |

  The 9B failed two limits, so Kevin chose the 4B. These are single runs on an M2 with macOS 15.5.

## Design

```
 Electron window: React UI, records the microphone
        |  Electron IPC, through a small preload API
 Electron main process: starts, watches, and stops the models
        |-- HTTP on 127.0.0.1 --> chat_server.py, running Qwen with mlx_lm.server
        '-- stdin/stdout -------> transcriber.py, running Parakeet
```

The MLX libraries we use are Python, so the two models run as Python processes that the app manages. You never have to start them by hand.

| Part | Library | Why |
|---|---|---|
| Desktop app | Electron, `electron-vite` | A real Mac app that can record audio and manage the model processes. `electron-vite` sets up the TypeScript build and live reload. |
| Chat behavior | React, `assistant-ui` | Made for AI chats. Handles the message list, scrolling during streaming, the text box, stop, copy, and the chat list, while our own code keeps the data. |
| Look | [Beautiful UI](https://beautifului.dev), Tailwind CSS | Designed for agent chats. Its components are copied into the project, so we can edit them. |
| Formatted answers | `streamdown` | Renders Markdown while it is still arriving. Its add-ons cover code highlighting and KaTeX math, and it plugs into `assistant-ui`. |
| Microphone | Web Audio, built into Electron | Produces the raw samples Parakeet needs, with no extra library or ffmpeg. |
| Saved chats | SQLite, built into Electron through `node:sqlite` | One local file, with full-text search and no native add-on to compile. Tested in Electron 45.8.2 on Linux. |
| Chat model | `mlx-lm` | Its built-in server already handles streaming, prompt caching, and separating thinking from the answer. Its Qwen3.5 code skips the checkpoint's vision weights, which we do not need. |
| Speech to text | `parakeet-mlx` | Runs the requested Parakeet model on the Mac's GPU without NVIDIA's NeMo toolkit. |
| Web pages | `defuddle`, `linkedom`, `minisearch`, `node-fetch`, `request-filtering-agent` | Take the text out of a page, pick the parts that matter, and keep out of the home network. |
| Avatar | `three` | The usual library for 3D in a web page. |
| Packaging | `electron-builder`, `uv` | Builds the `.app`. A bundled copy of `uv` installs the locked Python environment on first launch. |

Versions checked on 2026-12-24: Electron 45.8.2, electron-vite 6.0.0, electron-builder 26.18.0, streamdown 2.8.4, assistant-ui 0.16.0, mlx-lm 0.32.2, parakeet-mlx 0.8.2. Lock them with `package-lock.json` and `uv.lock`.

### UI libraries

Kevin suggested Beautiful UI and Emil Kowalski's [`pick-ui-library`](https://github.com/emilkowalski/skills/tree/main/skills/pick-ui-library) skill. The skill's list has no chat library, so `assistant-ui` is our own choice. The smaller pieces follow the skill:

| Need | Library |
|---|---|
| Menus, dialogs, and tooltips | Base UI |
| Short notices, such as "Chat deleted" | Sonner |
| Shared UI state | Zustand |
| Conditional class names | clsx |
| Code highlighting | Shiki, already used by `streamdown` |

Beautiful UI supplies appearance, not behavior. For example, its prompt bar comes with a made-up model list and pretend dictation. We use its design tokens, sidebar, prompt bar, and thinking section, remove the demo content, and connect them to `assistant-ui` and the real microphone. Its sidebar uses an icon set that needs a paid license, so we replace those icons with open source Lucide ones.

### Tradeoff

Electron uses more memory and disk than a lighter window would, likely a few hundred megabytes of each. That is small next to the models.

## Behavior

### Mic button

One button supports both styles, decided by how long it is pressed:

1. Press: recording starts right away, without waiting to see if it is a click or a hold.
2. Release after 300 ms or more: it was a hold. Stop and transcribe.
3. Release sooner: it was a click. Keep recording until the next click.

States are `idle -> opening -> recording -> transcribing -> idle`. Other rules:

- **Control+M does the same as the button,** whether tapped or held. It can be changed in settings, but not to a Command shortcut, because macOS does not report when a letter is released while Command is down.
- Enter finishes a recording without sending it, so the text can be checked first. A second Enter sends.
- Escape cancels and discards the recording.
- Losing the pointer or window focus during a hold stops the recording.
- Clips under 0.3 seconds are dropped.
- Recording stops by itself at 2 minutes, with a visible timer.
- The transcript is inserted at the cursor and never replaces typed text.

### Transcription

1. The window records with `getUserMedia` and an `AudioWorklet`, using a 16 kHz mono audio context.
2. On stop, it sends the samples to the main process, which passes them to `transcriber.py`.
3. The transcriber returns the text:

```python
# from parakeet_mlx.audio import get_logmel
mel = get_logmel(mx.array(samples), model.preprocessor_config)
text = model.generate(mel)[0].text
```

`model.transcribe()` accepts only a file path and calls ffmpeg, so we use the lower-level calls above. The transcriber loads the model once and handles one clip at a time. Audio stays in memory and is never written to disk. Live partial text is possible later with `transcribe_stream`.

### Chat

The main process sends requests to `mlx_lm.server` and streams the reply to the window.

- **Thinking toggle, off by default.** Qwen3.5 thinks by default, which slows simple questions. We pass `chat_template_kwargs: {"enable_thinking": false}` unless the toggle is on. Thinking text appears in a collapsed section and is not sent back in later turns.
- **Sampling,** from the Qwen model card:

  | Mode | temperature | top_p | top_k | presence_penalty |
  |---|---|---|---|---|
  | Thinking off | 0.7 | 0.8 | 20 | 0 |
  | Thinking on, for code and math | 0.6 | 0.95 | 20 | 0 |

  The card suggests a presence penalty of 1.5 with thinking off. We use 0, because code has to repeat names.
- **Answer length.** Set `max_tokens` explicitly, because the server defaults to 512. We use 4,096, or 16,384 with thinking on.
- **Conversation length.** This Mac reads about 175 tokens per second, so rereading a long chat is the slowest thing the app does. Three things keep that rare and short:
  - The model gets at most about 8,000 tokens of history, by an estimate that runs high. The full chat stays saved and visible. Older messages are replaced by a summary, as described under [Long chats](#long-chats).
  - The model server remembers what it has read, as long as the next prompt starts the same way. So a chat changes its start rarely, and by a lot at once.
  - The server keeps the last few chats, up to 512 MB, so that writing a title or visiting another chat does not push this one out.

  While a long chat is read, the window shows how far it has got.
- **Stop.** Closing the stream ends generation in the model server.
- **System prompt.** Short: be concise, label code blocks with a language, write math in LaTeX, and say when unsure.

A 4B model will make arithmetic and factual mistakes. A calculator tool is the first improvement to consider after version 1.

### Saved chats

The sidebar works much like the Claude app: **New chat** at the top, then a search box, then chats grouped by Today, Yesterday, Previous 7 days, and Older.

- **Saving is automatic.** Your message is saved when you send it. The answer is saved about once a second while it streams, so a crash loses very little.
- **Reopening a chat continues it.** The model gets that chat's earlier messages again. The first reply after switching can be slower, because the model may have to reread them.
- **Chats are separate.** Nothing said in one chat is shown to the model in another. Chats in a workspace share its instructions and files, not their messages.
- **Titles.** A new chat is named from its first message. After the first answer, Qwen suggests a short title, unless you have already renamed it.
- **One answer at a time.** You can read other chats while an answer finishes in the background, and the sidebar shows which chat is busy. Sending elsewhere waits until it finishes or you stop it, because two answers at once would be slow and use more memory.
- **Archiving** takes a chat out of the sidebar without deleting it. Search still finds it, and a new message brings it back.
- **Deleting** asks first, then removes the chat permanently.
- **Unsent text** is kept separately for each chat. A transcript goes to the chat where you started recording, even if you switch away.
- **Empty chats** are not saved until the first message.

### Workspaces and files

A workspace is a group of chats that share instructions and files. A chat belongs to one workspace or to none, and can be moved. Deleting a workspace deletes its instructions and files, and its chats go back to the main list.

Files can be added to a workspace, or attached to a message with the paperclip, by dropping, or by pasting. The app reads PDFs (`unpdf`), Word documents (`mammoth`), and any text or code file, up to 20 MB. It keeps only the text, not a copy of the file. Scans and pictures are refused, because the model runs without its vision part.

This Mac reads about 175 tokens per second, so files cannot simply all go into every prompt:

- **Workspace files** go into the system prompt whole, up to about 2,000 tokens in all. The system prompt stays the same between questions, so the model reads it once.
- **Attached files** go in front of their message whole, up to about 3,000 tokens.
- **Everything longer** is cut into passages of about 300 tokens and searched for the words of each question, with SQLite's full-text search. The best matches, up to about 1,500 tokens, go in front of that question. When there is nothing to search for, as in "summarize this", the model gets the start of the file.
- **What was given stays with its message,** so the prompt keeps the same start, and no passage is given twice.
- **The answer says what was read,** and whether it was only parts of a file.

The search matches words, not meanings, so a question in other words than the file uses can miss. An embedding model would find those, at the cost of more memory and another download.

### Long chats

A chat that fills up is compacted: the model summarizes it, and from then on reads the summary in place of the older messages. All messages stay saved and visible, and a line in the chat shows where the summary takes over.

- **When.** After an answer, once the chat takes 80% of the 8,000 tokens. The model still remembers the chat then, so it only has to write the summary, and nobody is waiting. A new message interrupts it. If a chat is too long before an answer, it is compacted first, and the chat says so.
- **What stays.** The newest messages, word for word, up to a quarter of the room, and the last exchange even if it is longer. The summary has at most 700 tokens and goes at the end of the system prompt. The next summary replaces it, and is told to carry over what still matters.
- **Your own words.** Beside the summary, the model keeps your earlier messages word for word, up to 200 tokens each and about 900 together. If they do not all fit, a third of the room goes to the oldest and the rest to the newest, and it is told where some are missing. They are taken from the saved chat each time, so they never go through a summary and cannot be distorted by one. The line in the chat and the context view show them.
- **Afterwards** the model reads the shorter chat once in the background, so that the next answer starts quickly. A question in the same chat waits for that to finish, because the model server only keeps what it has read to the end.
- **If it fails,** the oldest messages are left out, and a notice says so. The same notice appears in chats that were already longer than the limit before they were first summarized.
- **The context view,** beside the microphone, shows how full the context is and what fills it, and can compact a chat right away. Its numbers are the app's own estimates, which run high for plain text.

With the real model on the M2 Air, writing the summary of a chat with two long logs took 7 to 9 seconds, and reading the shorter chat about 23, because its last message alone had about 3,000 tokens. The names from the first message were remembered.

A summary by a 4B model can lose or distort details. Exact numbers and code from far back are better pasted again.

### Usage

The settings page shows messages sent, tokens written and read, and recorded time for each day. The model server reports the tokens. For an answer that was stopped, the app counts them itself. Tokens that the model still remembered are not counted as read, and neither is what it reads when the app opens. The counts are in a table of their own, so deleting a chat does not change them. Days before this was added only have their messages.

### Database

The database is `chats.db` in the app's data folder, `~/Library/Application Support/`:

| Table | Main columns |
|---|---|
| `workspaces` | id, name, instructions, folder, allowed, created_at |
| `chats` | id, workspace_id, title, title_is_custom, draft, archived, summary, summary_through, summary_partial, mode, auto, created_at, updated_at |
| `messages` | id, chat_id, position, role, content, thinking, thinking_ms, steps, status, error, trimmed, context, sources, changes, created_at |
| `files` | id, name, size, tokens, workspace_id or message_id, created_at |
| `passages`, `passages_fts` | The text of the files in pieces, and its index |
| `artifacts` | id, chat_id, name, created_at, uploaded_version, deleted |
| `usage` | day, messages, read, written, speech_seconds |
| `messages_fts` | Full-text index of message content, for search |

`status` is `waiting`, `streaming`, `done`, `stopped`, or `error`. Any message still marked `waiting` or `streaming` at launch is changed to `stopped`. Schema changes are numbered with SQLite's `user_version`, and the file is copied before each upgrade.

### Artifacts

The model can make files with three tools: `write_file`, `edit_file`, and `read_file`. `mlx_lm.server` already understands Qwen's tool calls, so `assistant.ts` only runs them and lets the model go on, for at most 8 rounds.

- **"Make a file" is a switch for one message.** Without it, the model sometimes saved a file for a plain coding question. It puts a note in front of the message, as the project modes do, because leaving out the tools would make the model reread the whole chat. Answering again keeps the switch as it was.
- **The app enforces the switch.** While it is off, a new file from `write_file` is shown in the chat as text or code instead, so nothing has to be written twice. It is also put in the folder of the chat's commands, so that code can be written and then run. A command that only writes one file, such as `cat > a.js << EOF`, counts as `write_file`, because the real model tried that too. Files that the model made earlier can always be changed.
- **Each artifact is an ordinary file** in `artifacts/<id>/` in the app's data folder, and belongs to one chat. There is no second copy of its content in the database, so edits made in another program count too.
- **Every artifact has a page** at `http://127.0.0.1:47821/a/<id>`, which checks for a new version every second. Markdown is formatted, web pages and SVG pictures are shown, and anything else is highlighted as code. The panel in the app shows the same page.
- **Public links** are optional. After `npm run cloud:setup`, a Cloudflare Worker serves the same page from a Durable Object, which always returns the newest version. Public pages check every 5 seconds, because Cloudflare's free plan allows 100,000 requests a day. Uploads and deletions that fail are repeated until they work.
- **Another cloud** needs only the three methods of `Cloud` in `artifacts.ts`.
- **Earlier tool calls stay in the prompt** exactly as they were, so that the model server recognizes what it has read. When they no longer fit, the model is told the names of its files instead.
- **Web pages made by the model are kept apart.** They run in a sandbox, cannot load or send anything, and cannot leave for another website, so links to other sites do not work inside them.

### Projects

A workspace can have a project folder. Its chats then get five other tools, `search_files`, `read_file`, `edit_file`, `write_file`, and `run_command`, in place of the ones for artifacts. The code is in `src/main/project/`.

- **It is chosen on the workspace's page.** A chat gets it by being moved into that workspace. The model is told to say so when it needs the user's files.
- **An ordinary chat can run commands too,** in a folder of its own, `chats/<id>/` in the app's data folder. Rules, sandbox, and approvals are the same, but there is no "Always allow" and no Undo. The chat's artifacts are copied there before a command, and changes to them are copied back. Links are never followed in either direction, because an artifact can have a public address. Deleting the chat deletes the folder.
- **Two switches for each chat.** The mode (Plan, Build, or Debug) says what the model may do, and approvals (Ask or Auto) say when it has to ask. The app enforces both, whatever the model does. Switching to Build is also the way around Debug's rule that a command comes first.
- **The mode's instructions go in front of the newest message,** not into the system prompt, so that the model server still recognizes the chat after a switch.
- **Every command is tagged** safe, destructive, or unknown, in `judge.ts`. A command is safe only if every part of it is on a list of commands known to be harmless. `cc-safety-net` and the model's own opinion can add a warning, but never take one away. Auto stops at everything that is not safe. That includes running a file of the project, such as `node report.js`, because the app cannot tell what it does.
- **Always allow** makes one command, word for word, run without asking in all chats of the workspace, in both approval settings. It is not offered for a command tagged destructive, and a command that is later tagged so asks again. The list is on the workspace's page, and choosing another folder empties it. The files that a command uses can still change after it was allowed.
- **Commands run in a sandbox,** `@anthropic-ai/sandbox-runtime`, for at most 60 seconds. They write only in the project and in a temporary folder, read nothing else in the home folder, and have no network. Git gets the user's name and email, but not the settings file.
- **File tools stay in the project,** do not follow links out of it, and refuse `.git` and files that usually hold passwords. An edit needs a file that the model has read and that has not changed since.
- **Undo.** Before an answer's first change, the project is copied to `restore/` in the app's data folder, which takes almost no space on a Mac's disk. Each step records what it changed, so edits the user makes meanwhile are kept. If a file has changed again since, nothing is undone. Folders such as `node_modules` and `.git` are left out, and copies of the last 20 answers are kept. If the folder is too large to copy, Auto asks before every change.
- **While a step waits for the user, other chats go on.** If the app closes, the step is not done.
- **An answer stops** after 15 rounds, or when the model asks for the same thing three times in a row.

Tried with the real model on the M2 Air, once, with thinking off: it did 20 of 20 small jobs in 8.5 minutes, from 3 to 68 seconds each. With thinking on, also once, it did 18 of 20 and took half again as long, so thinking stays off unless it is turned on. In both failures it said that broken code worked. These were tiny projects, so large ones may go worse.

Not built yet: shortening old results within a long answer, internet access for commands, and clicking through websites or filling in forms.

### Web

The model can search the web with `web_search` and read a page with `read_page`, in every chat and project. The code is in `src/main/web/`.

- **Searches go to DuckDuckGo,** on its plain page for browsers without JavaScript. It needs no account or key, and says that it does not keep a search history. It is not an official interface, so it can change, or refuse searches for a while if there are many. The chat then says so. Another service needs only a replacement for `searchWeb` in `search.ts`.
- **The model is told today's date,** at the end of the system prompt and with the search results. Without it, it looked for last year's versions, and called a past eclipse the next one. Dates of the last year that are over are marked, because pages written before then still call them "next". When the day changes, the model reads an open chat once more.
- **What leaves the Mac is on screen.** Each search shows the words that were sent, and each page its address. The websites that are read see the Mac's internet address, as with any browser, but no cookies.
- **The "Web" button** under the text box turns it off, and stays as it was left. The tools stay in the prompt, so that the model need not reread the chat. Instead, a note in front of the message says that they are off, and the app refuses them.
- **Pages are cut down to what matters.** `defuddle` takes the main text out of a page, in a thread of its own. Of a long page, the model gets the start and the passages that best match what it is looking for (`minisearch`), up to about 1,500 tokens. One answer can read about 4,500 tokens from the web, in at most 5 searches and pages. After that, it is told to answer. PDFs work too. Pages that only appear with JavaScript do not.

A page can hold text that is written to mislead the model, and a small model may follow it. So the app does not rely on the model here:

- **Nothing runs by itself afterwards.** Once a chat has text from the web, every command and every change to a project asks first, even in Auto and even if it was always allowed.
- **Only known pages open:** those that a search in the chat has found, and those the user wrote. Links on a page do not count. Otherwise a page could have the model open an address with something private in it.
- **Pages cannot pretend to be the user.** Marks such as `<|im_start|>`, which the model would take for the real thing, are changed.
- **Nothing in a private network opens.** `request-filtering-agent` checks the address really connected to, also after a redirect.

A page can still make an answer wrong, or make the model search for something else, which the chat shows.

### Settings and colors

The buttons of the text box stay on one row. They show their names while there is room, and only icons when it is narrow.

Settings cover the page that is open, and closing them brings it back.

- **One file.** `settings.json` in the app's data folder, written by the main process. A value that makes no sense is ignored, so a damaged file cannot stop the app. Settings are loaded before the first drawing, so the window never flashes in other colors.
- **Adding a setting** takes three lines in `shared/settings.ts`: its type, its default, and its check. A new shortcut is one line in `ACTIONS` and one in `shortcuts.ts`, and appears on the page by itself.
- **A palette is three numbers:** two OKLCH hues and a tint. `styles.css` mixes every color from them, with fixed lightness, so text stays readable at any hue. A test measures the contrast at 36 hues and in gray, in light and dark, and asks for at least 4.5 to 1.
- **Color carries meaning** where it can: files are colored by their type, workspaces each have their own color, and the main button and your own messages use the palette.
- **Light and dark** also apply to menus and artifacts, through Electron's `nativeTheme`. The artifact panel gets the palette in the part of its address after the `#`, which is never sent to a server and is not in copied links.
- **Shortcuts are matched by the place of the key,** because Option changes the letters. Keys needed for typing, keys of macOS, and keys already in use are refused, with the reason.

### Updates

After each merge, GitHub Actions runs the tests, builds the app on a Mac, and publishes it as release `0.1.<one more than the last>`. `npm run release` does that from a Mac too. `updates.ts` finds the newest release, and one click installs it.

- **No sign-in is needed,** because the repository is public. The app holds no token.
- **Electron's updater is not used,** because it only accepts apps signed with an Apple developer ID. Instead the app checks the download itself: the checksum that GitHub gives, the seal of the app, its name, and its version.
- **A small script swaps the two versions** (`swap.ts`) once the app has closed, by renaming folders. It keeps the old version and a copy of the chat database until the new version shows its window. If that never happens, it puts both back and the app says so.
- **It never interrupts.** The restart waits for answers, commands, questions to the user, transcription, setup, recordings, unsent files, and typing. "Cancel" works until the restart.
- **It needs about five times the download** in free space for a moment, and checks that first.
- **It costs nothing,** because GitHub's standard runners are free for public repositories.
- **Permissions:** without a developer ID, macOS sees each version as another app, and may ask for the microphone again.

### Avatar

A character drawn with three.js stands above the empty chat, or at the bottom of the sidebar during a conversation. `mood.ts` turns the state of the app into a mood, `pose.ts` turns the mood, the pointer, and clicks into a pose, and `characters.ts` builds the characters out of simple shapes, so there are no model files to load.

- **To add a character,** build it in `characters.ts` from the same skeleton and face, and name it in `AVATARS` in `shared/settings.ts`. It then appears in the settings.
- **It shares the graphics chip with the models,** so it draws 30 frames a second at most, and 15 while the model works. It draws none once nothing has happened for 45 seconds, or about 2 seconds after the window loses the focus.
- **Its cost:** on the M2 Air, answers came at 24.2 characters a second with it and 24.7 without, over three rounds each. That is less than the rounds differed among themselves. The Mac was busy with other work, so this has not been measured on a quiet one.
- **When hidden,** it gives back its graphics memory. If it is hidden at launch, its code is never loaded.
- **With less motion** chosen in macOS, it changes its pose but does not move by itself.

### Privacy and safety

- The model server listens only on `127.0.0.1`, on a port picked at launch. It answers only requests that carry a random token made for that launch, so a web page in your browser cannot use it.
- The window runs with context isolation and sandboxing on, and Node integration off. It can reach only the few functions the preload script exposes.
- Only microphone permission is granted, and only to the app's own page.
- HTML in an answer is shown as text, pictures are never loaded, and a strict content security policy blocks anything that does not ship with the app. Web links open in your normal browser.
- The app goes online only for the setup, for the web while "Web" is on, and for artifacts once you connect a cloud. See [Web](#web).
- Chats are stored only on this Mac. Artifacts are too, until you connect a cloud. The app does not encrypt the file, so it relies on your Mac login and FileVault.
- Fonts, KaTeX styles, and highlighting files ship with the app instead of loading from a CDN.

## Memory

Measured on the Mac with `check_models.py`: 2.45 GB for Qwen3.5-4B and 1.26 GB for Parakeet after loading, and 4.94 GB at the peak with a long chat and a transcription at the same time. Electron adds a few hundred megabytes.

The models load one after the other, so that their loading peaks do not add up, and MLX's own cache is held to 256 MB per process.

## Project layout

```
src/
  shared/
    settings.ts      settings, palettes, and shortcuts, with their defaults
    days.ts          local dates, for the usage page
    types.ts         what the window and the main process say to each other
    artifact-pages.ts  what artifact links answer, here and in the cloud
  viewer/            the page that shows an artifact
  main/
    index.ts         window, permissions, IPC
    setup.ts         install Python packages, download the models
    process.ts       run a Python script that reports in JSON lines
    models.ts        start, restart, and stop the two models
    llm.ts           prompts, history limit, streaming
    assistant.ts     one answer at a time, saving, titles
    tools.ts         the tools the model may use
    artifacts.ts     files the model makes, and keeping the cloud up to date
    artifact-server.ts  their pages on this computer
    cloud.ts         uploads to the Worker
    context.ts       which files, and which parts of them, the model gets
    quotes.ts        which of your older messages stay word for word
    compact.ts       when and how a long chat is summarized
    project/         work in a project folder
      projects.ts    which folders are open, and where programs are
      answer.ts      one answer's steps: ask, do, and record
      tools.ts       the tools, and what each mode allows
      modes.ts       instructions of each mode, and limits
      files.ts       search, read, and change files
      judge.ts       could this command be destructive?
      run.ts         run a command in the sandbox
      restore.ts     copies of files, for undo
    web/             search the web and read pages
      tools.ts       one answer's searches and pages, and how much it may read
      search.ts      DuckDuckGo
      addresses.ts   which pages may be opened
      download.ts    get a page, but not from a private network
      read-page.ts, read-html.ts  the text of a page
      dates.ts       mark dates that are over
      excerpt.ts     the parts that fit the question
      clean.ts       take away what the model would misread
    passages.ts      cut texts into passages, pick words to search for
    extract.ts       text out of PDFs, Word documents, and text files
    read-file.ts     run extract.ts in its own thread
    db.ts            save, load, and search chats, workspaces, and files
    settings.ts      save and load the settings
    updates.ts       find, download, and check a new version
    swap.ts          put it in the place of the old one
    config.ts        system prompt, limits, sampling
  preload/index.ts   the API the window may use
  renderer/src/
    store.ts         what is on screen
    voice.ts         recording states, and where the text goes
    press.ts         click or hold
    recorder.ts      microphone to 16 kHz samples
    shortcuts.ts     what each shortcut does
    keys.ts          read, show, and check shortcuts
    settings.ts      the settings, as the window sees them
    theme.ts         put the mode and palette on the page
    colors.ts        colors of files and workspaces
    avatar/          the 3D character
    components/      sidebar, chat, workspace, archive, settings, text box, mic button, Markdown
    beautiful-ui/    design tokens and one component, copied from Beautiful UI
cloud/
  worker.ts          public artifact links, on Cloudflare
  setup.js           puts the Worker on your account
python/
  chat_server.py     Qwen server, with a token, exits when the app does
  transcriber.py     Parakeet process
  download_models.py first-launch download, with progress
  check_models.py    does everything fit and run fast enough on this Mac?
  models.json        exact model versions
tests/
  unit/              Vitest
  app/, fakes/       Playwright, with pretend models
  real/              Playwright, with the real models, on a Mac
  packaged/          Playwright, updating the packaged app, on a Mac
  trial/             20 small project jobs for the real model, on a Mac
```

## Milestones

1. **Prove the models on the Mac.** Done. Qwen3.5-4B passed every limit, and the 9B did not.
2. **Text chat in Electron.** Done.
3. **Saved chats.** Done, including a restart and a force quit during an answer.
4. **Voice.** Done, by button and by keyboard, with a computer voice. Kevin's own voice and microphone still have to be tried.
5. **Installable app.** Done. `npm run package` builds it, and nothing is left running after a force quit. It has not been tried with Wi-Fi off, though the models are told never to use the network.

Measured in the packaged app on the M2 Air, in a single run:

| What | Time |
|---|---|
| Ready to chat after opening, with the models downloaded | 13 s |
| First word of the first answer | 1.4 s |
| First word of a short question after that | 0.8 s |
| First word after pasting a long text (about 260 lines) | 21 s |
| First word of the next questions about that text | 1.4 s and 0.8 s |
| Text of a spoken sentence, after the recording stops | 1.3 s |

The whole app peaked at 5.7 GB of memory.

## Testing

| Check | What it covers |
|---|---|
| Playwright, driving the real Electron window | Sending, streaming, stopping, formatting, saved chats, restarts, and both mic styles. Uses pretend models and a beep as the microphone, so it is quick and repeatable. |
| Playwright screenshots | Light and dark mode, reviewed by eye. |
| axe, run through Playwright | Accessibility: labels, contrast, and keyboard use. |
| Vitest | Saving, searching, deleting, and upgrading chats, history trimming, and click-versus-hold timing. |
| pytest | The Python processes, run with tiny random models: access token, streaming, stopping, and exiting with the app. |
| TypeScript and ESLint | Type errors and common mistakes. |
| `python/check_models.py`, on the Mac | Memory, speed, and transcription with the real models. |
| `npm run test:packaged`, on a Mac | Two updates of the packaged app: one that works, and one that does not start and is put back. GitHub runs it before it publishes a version. |
| `npm run test:real`, on the Mac | Code, math, long chats, thinking, stopping, and a spoken sentence, with the real models. It can drive the packaged app too. |

Last, a check only Kevin can do: speak 10 sentences with technical words such as "NumPy", "async", and "eigenvalue". Parakeet may mishear jargon. If so, `parakeet-mlx` supports boosting chosen words.

## Main risks

| Risk | Response |
|---|---|
| Not enough memory, or a fanless MacBook Air slowing down when hot | Qwen3.5-4B leaves room to spare. Speed when hot has not been measured. |
| Opening the mic takes a moment, so the first word could be cut off | "Listening" appears only once audio arrives. |
| The packaged app has no mic access | Include `NSMicrophoneUsageDescription`, ask with `systemPreferences.askForMediaAccess`, and test the built app, not only the development version. |
| Model processes outlive a crashed app | Both Python processes exit when their input pipe from the app closes. |
| Qwen writes math as `\( \)` or `\[ \]` | Convert those to the delimiters the renderer expects, but never inside code. |
| `node:sqlite` is a release candidate, so its functions could still change | Keep all database code in `db.ts`. `better-sqlite3` is a close replacement. |
| `assistant-ui` marks some of its chat list functions as experimental | Lock the version, and keep chats in our own database so the library can be replaced. |
| MLX and Electron change quickly | Lock versions and update on purpose. |

## Licenses

Qwen3.5-4B, `parakeet-mlx`, and `streamdown` are Apache 2.0. Electron, `mlx-lm`, `assistant-ui`, `three`, `defuddle`, `minisearch`, and Beautiful UI are MIT, and Beautiful UI's notice must stay with its copied files. Parakeet's weights are CC-BY-4.0, so credit NVIDIA if you share the app.

## Sources

- [Qwen3.5-4B model card](https://huggingface.co/Qwen/Qwen3.5-4B) and [4-bit MLX version](https://huggingface.co/mlx-community/Qwen3.5-4B-MLX-4bit)
- [Parakeet model card](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) and [parakeet-mlx](https://github.com/senstella/parakeet-mlx)
- [mlx-lm server guide](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md)
- Electron docs: [security checklist](https://github.com/electron/electron/blob/main/docs/tutorial/security.md) and [microphone permission](https://github.com/electron/electron/blob/main/docs/api/system-preferences.md)
