# Local Voice Assistant

A small Electron desktop app for coding, questions, and math that runs its models entirely on an Apple Silicon Mac. It only goes online to look things up, and you can turn that off. Type, or talk by clicking or holding the mic button. Answers stream in with formatted code and equations. Chats are saved on your Mac, so you can switch between them and pick up where you left off.

- **Chat model:** [Qwen3.5-4B, 4-bit MLX](https://huggingface.co/mlx-community/Qwen3.5-4B-MLX-4bit)
- **Speech to text:** [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), through its [MLX conversion](https://huggingface.co/mlx-community/parakeet-tdt-0.6b-v3)

[PLAN.md](PLAN.md) explains the design and why the smaller Qwen was chosen.

## Workspaces and files

Group chats into a workspace to give them shared instructions and files. Attach files to a single message with the paperclip, by dropping them on the text box, or by pasting. PDFs, Word documents, and text or code files work. Scans and pictures do not.

Short files are read in full. Long ones are searched for the words in your question, and the answer says when only parts were read.

## Projects

Every chat has a terminal: ask it to run something, and it shows you the command first. In an ordinary chat, commands run in a folder of that chat's own and cannot see your files.

To work on your own files, open a workspace, or make one, and click **Choose folder** on its page. Every chat in that workspace can work on the project: search and read it, change files, and run commands. Two switches under the text box say how:

- **Plan** only looks, and ends with a plan and a **Build this** button. **Build** makes changes. **Debug** has to run something that shows the problem before it may change a file.
- **Ask** shows you every change and command first. **Auto** goes ahead, and stops at a command that may be destructive or that the app cannot judge.

**Always allow** lets one command, such as `node report.js`, run without asking from now on. The workspace's page lists these commands, and you can remove them there. Commands that may be destructive always ask.

Commands can only write inside the project and a temporary folder, cannot read the rest of your home folder, and have no internet. **Undo** under an answer puts the files back that it changed. It does not undo Git commits, or changes in folders such as `node_modules`.

## Web

The model can search the web with DuckDuckGo and read pages when a question needs it, or when you ask it to look something up. You can also name a page, as in "read example.com/news". Each search and page is shown in the chat, with exactly what was sent.

This is the only part of a chat that leaves your Mac: the words it searches for, and visits to the pages it reads. Click **Web** under the text box to turn it off. Everything else works offline.

Text from a web page could try to trick the model. So once a chat has read something from the web, it asks before every command and every change to your files, even in Auto. Start a new chat to go back to normal.

## Settings

Open settings from the bottom of the sidebar, the menu bar, or with Command+Comma:

- **Appearance:** light, dark, or the same as your Mac; seven palettes, or one mixed from a color you pick; and the text size.
- **Writing:** send with Enter or Command+Enter, and show or hide the keys under the text box.
- **Shortcuts:** click one and press the new keys.

They are saved in `settings.json`, in the same folder as your chats.

## Updates

When there is a new version, a card at the bottom of the sidebar offers it. Click **Update**: the app downloads it, waits until the current answer, command, or recording is finished, and restarts. Chats, settings, and models stay as they are. If the new version does not start, the old one is put back by itself.

The app asks GitHub for the newest version when it opens and every four hours, which the settings can turn off. It sends nothing about you or your chats.

macOS may ask for the microphone again after an update, because the app has no Apple developer ID.

## Avatar

A small 3D robot or cat shows what the assistant is doing: listening, thinking, answering, or sorry when something fails. It looks at your pointer. Click it to play, or drag it to turn it around. It takes its colors from the palette.

Hide it with the robot button at the top of the sidebar or with Shift+Command+A, and choose the character in the settings.

## Keyboard

These are the keys the app starts with. Enter, Shift+Enter, and Escape are fixed, except that Command+Enter can send instead.

| Keys | What they do |
|---|---|
| Enter | Send. While recording, finish the recording and put the text in the box. |
| Shift+Enter | New line |
| Control+M | Microphone. Tap to start and tap to stop, or hold while you speak. |
| Escape | Throw the recording away, or stop the answer |
| Command+N | New chat |
| Command+K | Search chats |
| Command+B | Show or hide the sidebar |
| Shift+Command+T | Turn "Think first" on or off |
| Shift+Command+F | Turn "Make a file" on or off |
| Shift+Command+L | Switch between light and dark |
| Command+Comma | Open or close settings |

## Install

You need an Apple Silicon Mac, [Node.js](https://nodejs.org) 22.12 or newer, [uv](https://docs.astral.sh/uv/), and about 8 GB of free disk space.

```sh
npm install
npm run package
open dist/mac-arm64
```

Drag **Local Voice Assistant** to Applications. The first launch installs its Python packages and downloads the models, about 5.6 GB. After that it only needs the internet for [updates](#updates), and answers work without it. To avoid building the app yourself, download the newest version from the [releases](https://github.com/kleongf/local-voice-assistant/releases/latest). macOS then asks you to allow it once under System Settings > Privacy & Security, because the app has no Apple developer ID.

The app is signed for the Mac that built it. To give it to someone else, it would need an Apple developer ID.

Chats are in `~/Library/Application Support/Local Voice Assistant/chats.db`, and the log is in `~/Library/Logs/Local Voice Assistant/`.

## Artifacts

Click **Make a file** under the text box, then ask for a document, a web page, or another file. The model makes it and shows it beside the chat. The button turns itself off once the message is sent, and without it, answers stay in the chat. Ask for changes at any time, and the open page updates by itself. The panel can open the file in your browser, copy its link, or show it in Finder. These links work on your Mac while the app is open.

To also give every artifact a public link, connect a free [Cloudflare](https://dash.cloudflare.com/sign-up) account once:

```sh
npm run cloud:setup
```

It opens your browser to sign in, puts a small Worker on your account, and saves its address and key in the app's data folder. From then on, **every artifact, old and new, is uploaded automatically, and anyone who has its link can read it.** The links are long and random, and search engines are asked not to list them. Deleting a chat deletes its artifacts, including the public copies.

To stop uploading, delete `cloud.json` from the app's data folder. To take everything offline, also delete the `assistant-artifacts` Worker in Cloudflare's dashboard.

## Develop

Every merge into `main` that changes more than a text runs the tests and publishes a new version, in `.github/workflows/release.yml`. If GitHub Actions is not available, `npm run release` does the same from a Mac with the newest `main`, without the tests.


```sh
uv sync --project python   # once
npm run dev
```

| Command | What it checks |
|---|---|
| `npm run typecheck`, `npm run lint` | Types, common mistakes, and formatting |
| `npm test` | Saving, searching, prompts, and the click-or-hold timing |
| `npm run test:trial` | Whether the real model can do 20 small project jobs, whether the sandbox holds, and how well it remembers two long chats after summarizing them, on a Mac |
| `npm run test:app` | The real window with pretend models, using Playwright and axe. It stays hidden, so you can keep working. To watch it, set `ASSISTANT_HIDDEN=0`. |
| `npm run test:packaged` | Two real updates of the app in `dist`, on a Mac: one that works, and one that is put back |
| `npm run test:python` | The Python processes with tiny random models |
| `npm run test:real` | The app with the real models, on a Mac. Set `ASSISTANT_APP` to test a packaged copy. |
| `uv run --project python python python/check_models.py` | Whether both models fit and run fast enough on this Mac |

## Credits

Speech recognition uses NVIDIA's Parakeet TDT 0.6B v3, licensed under CC-BY-4.0. The look is adapted from [Beautiful UI](https://beautifului.dev), under the MIT license in `src/renderer/src/beautiful-ui/LICENSE`.
