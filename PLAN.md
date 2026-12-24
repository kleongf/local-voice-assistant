# Implementation plan

## What we are building

A Mac desktop app built with Electron: a sidebar of saved chats, the open conversation, a text box, and a mic button. You type or speak a question, and a local model streams back a formatted answer. After first-time setup and the model download, it works with no internet connection.

**Version 1 is done when:**

- The mic button works both ways: click to start and click to stop, or hold and release.
- The transcript lands in the text box, where you can fix it before sending.
- Answers stream, with highlighted code, copy buttons, tables, and rendered equations.
- You can stop an answer midway, and turn thinking on or off.
- You can keep many chats, switch between them, and search, rename, and delete them. They are still there after a restart.
- It opens like any other Mac app, and quitting leaves nothing running.

**Not in version 1:** spoken replies, wake words, image input, running code, reading your files, facts remembered from one chat to another, automatic updates, and distribution to other people.

## Target Mac

- **Apple Silicon MacBook Air.** MLX, the framework used here, targets that hardware.
- **16 GB of memory,** confirmed by Kevin. That should fit Qwen3.5-9B, but without much room to spare, so milestone 1 measures it first.

## Design

```
 Electron window: React UI, records the microphone
        |  Electron IPC, through a small preload API
 Electron main process: starts, watches, and stops the models
        |-- HTTP on 127.0.0.1 --> mlx_lm.server, running Qwen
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

States are `idle -> recording -> transcribing -> idle`. Other rules:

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
  | Thinking off | 0.7 | 0.8 | 20 | 1.5 |
  | Thinking on, for code and math | 0.6 | 0.95 | 20 | 0 |

  A presence penalty of 1.5 may hurt code, which naturally repeats names. Test 0 against 1.5 in milestone 1.
- **Answer length.** Set `max_tokens` explicitly, because the server defaults to 512. Start with 4,096, or 16,384 with thinking on.
- **Conversation length.** Keep about 16,000 tokens of history and leave out the oldest turns first, with a notice in the UI. The full chat stays saved and visible.
- **Stop.** Closing the stream must end generation in the model server. Verify this rather than assume it.
- **System prompt.** Short: be concise, label code blocks with a language, write math in `$$` delimiters, and say when unsure.

A 9B model will make arithmetic and factual mistakes. A calculator tool is the first improvement to consider after version 1.

### Saved chats

The sidebar works much like the Claude app: **New chat** at the top, then a search box, then chats grouped by Today, Yesterday, Previous 7 days, and Older.

- **Saving is automatic.** Your message is saved when you send it. The answer is saved about once a second while it streams, so a crash loses very little.
- **Reopening a chat continues it.** The model gets that chat's earlier messages again. The first reply after switching can be slower, because the model may have to reread them.
- **Chats are separate.** Nothing from one chat is shown to the model in another.
- **Titles.** A new chat is named from its first message. After the first answer, Qwen suggests a short title, unless you have already renamed it.
- **One answer at a time.** You can read other chats while an answer finishes in the background, and the sidebar shows which chat is busy. Sending elsewhere waits until it finishes or you stop it, because two answers at once would be slow and use more memory.
- **Deleting** asks first, then removes the chat permanently.
- **Unsent text** is kept separately for each chat. A transcript goes to the chat where you started recording, even if you switch away.
- **Empty chats** are not saved until the first message.

The database is `chats.db` in the app's data folder, `~/Library/Application Support/`:

| Table | Main columns |
|---|---|
| `chats` | id, title, title_is_custom, draft, created_at, updated_at |
| `messages` | id, chat_id, position, role, content, thinking, status, created_at |
| `messages_fts` | Full-text index of message content, for search |

`status` is `streaming`, `done`, `stopped`, or `error`. Any message still marked `streaming` at launch is changed to `stopped`. Schema changes are numbered with SQLite's `user_version`, and the file is copied before each upgrade.

### Privacy and safety

- `mlx_lm.server` listens only on `127.0.0.1`. It allows every web origin by default, so start it with a restricted `--allowed-origins`.
- The window runs with context isolation and sandboxing on, and Node integration off. It can reach only the few functions the preload script exposes.
- Only microphone permission is granted, and only to the app's own page.
- Model output is rendered without raw HTML, under a strict content security policy. Web links open in your normal browser.
- Chats are stored only on this Mac. The app does not encrypt the file, so it relies on your Mac login and FileVault.
- Fonts, KaTeX styles, and highlighting files ship with the app instead of loading from a CDN.

## Memory

| Item | Size | Source |
|---|---|---|
| Qwen3.5-9B 4-bit | about 6 GB | Hugging Face file listing |
| Parakeet | 1 to 2.5 GB | Estimate from 0.6B parameters at 16-bit or 32-bit |
| Electron, Python, and conversation cache | 1.5 to 2.5 GB | Estimate |

That is roughly 8.5 to 11 GB while running. On this 16 GB Mac, that leaves about 5 to 7.5 GB for macOS and everything else, so a heavy browser or IDE could make it tight. Limit the server with `--prompt-cache-size 2`. If memory is tight, load Parakeet only when the mic is used.

## Project layout

```
src/
  main/
    index.ts         window, permissions, IPC
    models.ts        start, watch, and stop the Python processes
    chat.ts          talk to mlx_lm.server, trim history
    db.ts            save, load, and search chats
    config.ts        model names, limits, sampling
  preload/index.ts   the API the window may use
  renderer/src/
    App.tsx          chat state and layout
    Sidebar.tsx      chat list, search, rename, delete
    components/      Beautiful UI pieces, edited for this app
    MicButton.tsx    click and hold behavior
    recorder.ts      microphone to 16 kHz samples
    Message.tsx      Markdown, code, math, thinking section
python/
  launcher.py        runs the Qwen server, exits when the app does
  transcriber.py     Parakeet process
  pyproject.toml     mlx-lm and parakeet-mlx
tests/
```

| Preload function | Purpose |
|---|---|
| `onStatus(callback)` | Setup, download, load, ready, and error states |
| `listChats()`, `searchChats(text)` | Fill the sidebar |
| `openChat(chatId)` | Load one chat's messages |
| `renameChat(chatId, title)`, `deleteChat(chatId)` | Manage a chat |
| `saveDraft(chatId, text)` | Keep unsent text |
| `sendMessage(chatId, text, options)` | Save the message and start an answer, delivered as a stream of events. With no `chatId`, create the chat first |
| `stopChat()` | End the current answer |
| `transcribe(samples)` | Return the text of one recording |

## Milestones

Each one ends with something you can run.

1. **Prove the models on your Mac.** Two short Python scripts: one chats with Qwen, one transcribes a recording of your voice. Measure memory, time to first word, tokens per second, and transcription delay.
   *Done when both run together without heavy swapping. If they do not, choose a smaller chat model before building further.*
2. **Text chat in Electron.** The window, the managed Qwen process, and a UI with streaming, formatting, stop, and the thinking toggle.
   *Done when a set of 15 coding, general, and math prompts renders correctly, including half-finished code blocks and equations.*
3. **Saved chats.** The database, sidebar, search, rename, delete, and automatic titles.
   *Done when chats survive a restart and a force-quit during an answer, and switching chats never mixes their messages.*
4. **Voice.** Recorder, Parakeet process, and the mic button.
   *Done when click and hold both work 20 times in a row, and cancel, quick taps, and denied mic permission behave sensibly.*
5. **Installable app.** The packaged `.app`, first-launch setup with download progress, clean shutdown, and clear errors.
   *Done when a build from a fresh clone installs, runs with Wi-Fi off after setup, and leaves no model process behind after quitting or force-quitting.*

## Testing

Every milestone has to pass its checks before the next one starts.

| Check | What it covers |
|---|---|
| Playwright, driving the real Electron window | Sending, streaming, stopping, formatting, saved chats, restarts, and both mic styles. Uses fake models and a recorded sound as the microphone, so it is quick and repeatable. |
| Playwright screenshots | Light and dark mode, long chats, and small windows, reviewed by eye. |
| axe, run through Playwright | Accessibility: labels, contrast, and keyboard use. |
| Vitest | Saving, searching, deleting, and upgrading chats, history trimming, and click-versus-hold timing. |
| pytest | The Python processes, run with tiny random models: access token, streaming, stopping, and exiting with the app. |
| TypeScript and ESLint | Type errors and common mistakes. |
| `python/check_models.py`, on the Mac | Memory, speed, and transcription with the real models. |
| The packaged app, on the Mac | The same Playwright flow against the built `.app` with the real models. |

Last, a check only Kevin can do: speak 10 sentences with technical words such as "NumPy", "async", and "eigenvalue". Parakeet may mishear jargon. If so, `parakeet-mlx` supports boosting chosen words.

## Main risks

| Risk | Response |
|---|---|
| Not enough memory, or a fanless MacBook Air slowing down when hot | Milestone 1 measures both first. Fall back to Qwen3.5-4B. |
| Opening the mic takes a moment, so the first word could be cut off | Show "listening" only once audio arrives, and measure the delay in milestone 4. |
| The packaged app has no mic access | Include `NSMicrophoneUsageDescription`, ask with `systemPreferences.askForMediaAccess`, and test the built app, not only the development version. |
| Model processes outlive a crashed app | Both Python processes exit when their input pipe from the app closes. |
| Qwen writes math as `\( \)` or `\[ \]` | Convert those to the delimiters the renderer expects, but never inside code. |
| `node:sqlite` is a release candidate, so its functions could still change | Keep all database code in `db.ts`. `better-sqlite3` is a close replacement. |
| `assistant-ui` marks some of its chat list functions as experimental | Lock the version, and keep chats in our own database so the library can be replaced. |
| MLX and Electron change quickly | Lock versions and update on purpose. |

## Licenses

Qwen3.5-9B, `parakeet-mlx`, and `streamdown` are Apache 2.0. Electron, `mlx-lm`, `assistant-ui`, and Beautiful UI are MIT, and Beautiful UI's notice must stay with its copied files. Parakeet's weights are CC-BY-4.0, so credit NVIDIA if you share the app.

## Sources

- [Qwen3.5-9B model card](https://huggingface.co/Qwen/Qwen3.5-9B) and [4-bit MLX version](https://huggingface.co/mlx-community/Qwen3.5-9B-MLX-4bit)
- [Parakeet model card](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) and [parakeet-mlx](https://github.com/senstella/parakeet-mlx)
- [mlx-lm server guide](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md)
- Electron docs: [security checklist](https://github.com/electron/electron/blob/main/docs/tutorial/security.md) and [microphone permission](https://github.com/electron/electron/blob/main/docs/api/system-preferences.md)
