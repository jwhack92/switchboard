# Switchboard

One desktop app for all your Claude Code sessions.

Switchboard lists the Claude Code sessions of every project on your computer. You can start, resume, fork and watch them there, in one window or in several.

![Switchboard](build/screenshot.png)

### Key Features

- **Session Browser** — All your Claude Code sessions, grouped by project folder
- **Full-Text Search** — Find a session by what was said in it, or by title only (**Tt**)
- **Built-in Terminal** — Start sessions or plain terminals without leaving the app
- **Fork & Resume** — Continue an old session, or fork it into a new one
- **Session Names** — Names given in Claude Code are picked up. Double-click a name in the sidebar to change it
- **Projects** — The Projects tab puts folders, sessions, a plan, files and Git of one project on one page

## Sessions

- **The list** — Running and pinned sessions, and those that need you, stand under their folder. All others are behind **Older** at the end of the list, by folder. **View** above the list filters it, **+** starts a session in the Scratch folder, which belongs to no project. A right-click on a session or a folder, or **⋯**, has everything else. With the keyboard: `Tab` into the list, then `Up` and `Down`.
- **Launch options** — **+** on a project header starts Claude, Claude with options, or a plain terminal. **Claude with options…** sets the permission mode, worktree, Chrome, model, effort, allowed tools, extra system prompt, extra directories and a pre-launch command. **Resume with config** on an old session offers the same, without the worktree. Defaults for some of these are in **Global Settings** and in the settings of each project.
- **Shells** — **Shell Profile** in **Global Settings** sets the shell for plain terminals, shell tasks and pre-launch commands. On macOS and Linux, Claude starts in it too. On Windows, `claude.exe` starts without a shell unless there is a pre-launch command.
- **After a restart** — A bar offers to reopen the Claude sessions of the last run, in the windows they were in. **Reopen last sessions at startup** in **Global Settings** makes this automatic or turns it off. Plain terminals do not come back.
- **Before quitting** — When quitting would stop a session that works or waits for your answer, a terminal with a running program or a task, or would lose text that is not saved, one question names them first. **Ask before quitting** in **Global Settings** turns it off.
- **Staying awake** — **Keep the computer awake while a session works** in **Global Settings** is off at first. With it the computer does not go to sleep by itself until a minute after the last session has stopped or waits for you, and the status bar says **Kept awake**. The screen still turns off. It uses more battery.
- **Quick switcher** — `Ctrl+Shift+P` lists all sessions. Type part of a name, folder or project and press Enter. If another window shows the session, that window comes to the front. Typed text also finds projects and folders (**New session in …**) and what the app can do now, such as **Rename this session** or **Open Stats**. What you picked before comes first in its group. The global settings are in it too, by their names.
- **Settings** — `Ctrl+F` or `/` goes to the filter, which knows other names too: **zoom** finds **Text size**. The list beside the form leads to its groups. A setting that differs from its default says so, and **Reset** puts it back; it counts once you save. In the settings of a project, a ticked **Use global default** shows the global value, and what the project has of its own is marked. `Esc` empties the filter, then closes the page.
- **Back and forward** — The side buttons of the mouse go back to the session or page you looked at before in this window, and forward again. A session that has ended or moved to another window is skipped.
- **Waiting for you** — `Ctrl+Shift+A`, or the count in the status bar, lists the sessions of all windows that wait for your answer, the longest wait first. Each shows its question and its choices as buttons. A press sends that number, but only if the session still shows the same question. Questions that are long, want text or cannot be read for certain have only **Open**.
- **Since you were away** — `Ctrl+Shift+S` shows what each session of all windows did since you last looked at it: waiting with its question, failed, done or still working, how long it worked, what it said last, and the files it changed. A click on the name goes to the session, a click on the files to their changes, and **Mark all as seen** empties the list. A session counts as looked at while it is on screen and you use the window. When you come back after more than 10 minutes and something finished or waits, one line in the status bar offers the list, in one window only. Nothing is sent anywhere for it.
- **Saved prompts** — `Ctrl+Shift+E`, or **Prompts** in the status bar, lists texts you use often. `Enter` puts one at the prompt of the session on screen, `Ctrl+Enter` sends it too. Nothing is typed while the session works or asks something. **Edit list…** is where you add, sort, import and export them, for all projects or for one. `{project}`, `{folder}`, `{branch}`, `{date}` and `{clipboard}` are filled in, `{?Which file?}` asks you first. The **+** menu, the New Session dialog and the scheduled task dialog offer the same list.
- **Menu of the terminal** — A right click, or `Shift+F10`, offers what can be done now: copy, copy without the line breaks a program made at the edge, paste, find, search the selection in all sessions, open the link or file under the pointer, put the selection at the prompt of another session in this window, scroll to the end, and clear the scrollback. A program that uses the mouse gets the right click itself, and with `Shift` held nothing opens; the keys work there too.
- **Suggested commands** — When Claude suggests a command such as `! gcloud auth login`, it is a link in the terminal. A click puts it at the prompt and does not send it: read it, then press `Enter`. `Ctrl+click` sends it too, if it stands on one row. **Put the suggested command at the prompt** in the quick switcher does the same with the keyboard. In the message history, code blocks of a shell language have a **Put at the prompt** button. A command with several lines or hidden characters is refused, and a note says why.
- **Message history** — **View messages** on a session shows its conversation without starting it. **Find** searches all of it. A link at an agent call opens the conversation of that agent, and **Back** returns. A button on each message and code block copies it, **My messages** lists what you wrote, and **Export** saves the conversation or the selected part as a Markdown file.
- **Changed files** — A button in the terminal header, and in the right-click menu of a session. It lists the files the session and its agents changed or read with the file tools, and leads from a change to its place in the message history. When another running session changed one of the same files in the last hour, the header says so. When a turn ends that changed files, the header says how many, also when it was interrupted; a click lists them, and **Review** opens them in the Changes view of the project their folder is attached to. Files changed by a shell command are not seen.
- **Scripted runs** — Runs of `claude -p` and of the Agent SDK are not in the list of sessions, in the quick switcher or in a search. When there are any, **View** above the list has a line that shows them. A pinned one stays in the list, and so does one that somebody has gone on with in a terminal.

## Several Windows

`Ctrl+Shift+N`, or **New window** in the View menu above the session list, opens another window. All windows share the same sessions, and each running session is shown in one window at a time.

To move a running session, drag the handle at the left of its row, its grid card header or the terminal header. Drop it on another window, or outside all windows to give it a new one. A right-click on the handle lists the windows. A click on a session that another window shows brings it to this one.

Closing one of several windows does not end its sessions. The status bar of the others offers **Open the window again** for 20 seconds, and later the quick switcher has **Open the closed window again**: the window comes back with all its sessions that still run. Or click a session in another window to see it there. On Windows and Linux, closing the last window quits the app and ends all sessions.

## Session Grid Overview

`Ctrl+Shift+G`, or **Session overview** in the View menu above the session list, shows all sessions open in this window at once, in the order of their projects. The projects have headings when that costs no space.

![Session Grid Overview](build/screenshot-grid.png)

- **Live terminals** — Every card holds the full terminal of its session.
- **Status at a glance** — Each card shows a status dot and the time of the last activity.
- **Click to focus, double-click to expand** — Click a card header to focus it. Double-click it to go back to the single terminal of that session.

The grid stays on when a window reloads, but not after a restart of the app.

## Status Notifications

![Status Notifications](build/screenshot-notifications.png)

- **Needs you** — A session that asks a question or wants a permission says **needs you** in every window until you answer, and the taskbar button of its window flashes for a few seconds if you are not in that window. The line above the list counts these sessions; click it to go to the next one.
- **Working, finished and broken** — The sign in front of a session shows whether it works, has finished and was not looked at yet, or ended with an error. Rest the pointer on a session for its details.
- **Outside this window** — A mark says that another window shows the session, that it runs in another program, or that it works or asks in the background.
- **Outside the app** — **Global Settings** can turn on a system notification when a session needs you, and another when one has finished. Click it to go to the session. There is none for a session you are looking at, for a muted or archived one, or for one in a snoozed project. The app's taskbar icon counts the sessions that need you; that can be turned off there too.
- **Voice** — Click **Voice off** in the status bar to have replies and alerts read aloud, in every window. Several sessions are heard one after the other. **Global Settings** has the voice, the speed and what is spoken.

## File Side Panel & IDE Emulation

**Files** in the terminal header browses the folder of a session in a panel next to the terminal. The field above the list finds files by a few letters of their name and words in the files of the whole folder; ignored files are left out in a Git repository. File links and full file paths in the terminal output open there too.

![IDE Emulation](build/screenshot-ide.png)

Switchboard can also act as an IDE for Claude. This is off by default: turn on **IDE Emulation** in **Global Settings**. It applies to sessions started after that. Leave it off to let Claude use your own editor, such as VS Code or Cursor.

- **Diff review** — A file change that Claude proposes appears as a diff that you can edit, accept or reject.
- **Inline & side-by-side** — Switch between the two views. Your choice is remembered.
- **Partial acceptance** — In the inline view you can accept or reject single chunks, then accept the result.

## Git

- **Git tab** — On a project page, **Changes** shows the branch, the changed files and their diffs. One file or all of them below each other, unified or side by side, in the colors of the language. `N` and `P` go to the next and previous change, `O` or a click on a line number opens the file there, and `R` marks a file as reviewed until it changes again. Looking changes nothing in the repository; **Add to .gitignore** and saving a file you opened do. Each file names the session that changed it last since its last commit, and how many more did; a click opens the session. The list can be grouped by session, and shows only one session's changes when you come from its **Changed files**. This is known from what the sessions reported, so a file changed by a shell command has no session. A changed picture is shown before and after, with its sizes. A right-click on the project, or on a folder in the Sessions tab, opens the repository in the browser when its origin is on GitHub, GitLab or Bitbucket.
- **History** — The other half of the Git tab, and a button in the terminal header. It shows the commit graph, the files of a commit and their diffs. `Ctrl`+click (`Cmd`+click) a second commit to compare two.

## Schedules and Tasks

- **Schedules** — Use the clock on a project header to start sessions with a saved prompt at set times, from every 15 minutes to every week. Switchboard must be running. **Catch up on missed runs** runs a missed one at the next start. **All scheduled tasks** in the menu of the clock, or **Scheduled tasks** in the quick switcher, shows for each one what became of its last run, when it runs next, and its last 20 runs: finished with the first line of the reply, waiting for you, stopped, not started and why, or missed because Switchboard was not running or the computer slept. A missed run is made up for with one press. A task starts one session at a time: a time that comes while its last run is still at work is left out, and the list says so. When the clock is put forward in spring, a time in the skipped hour runs right after it. **Stop tasks** in the status bar stops all schedules until you press **Resume**.
- **Tasks** — The task button on a project header runs the tasks from `.vscode/tasks.json` and keeps their output. Switchboard shows the commands and asks before the first run, and again when they change.

## Plans, Memory and Stats

- **Plans** — View and edit the plan files in `~/.claude/plans`.
- **Memory** — The **Agent Files** tab: view and edit `CLAUDE.md`, memory files and other Markdown files that Claude uses, global and per project.
- **Activity** — The **Stats** tab shows a heatmap of your activity and your usage limits.
- **Tokens** — The second page of **Stats** counts tokens per project and day, per model and per session. Click a session to see how its context grew.

## Processes

**Processes** in the status bar lists the running sessions of every window with the memory, CPU and number of processes each one uses, the heaviest first. A row opens into its processes, and **End** stops a session. Memory that processes share is counted in each of them; CPU is a share of the whole computer (100% is every core busy). Beside the button stands the memory of all of them together, read every 30 seconds, and a hint when the computer has less than 10% free (not on a Mac).

## Help

**Help** in the status bar, or `F1` outside a terminal, lists what is new and all keys, with one search over both. **Show me** opens the place an entry is about. A dot at the button means that an update brought entries you have not seen.

`Ctrl+Shift+H` opens Help at the keys, from a terminal too. So does **Keyboard shortcuts** in **Global Settings** and in the quick switcher.

## Keyboard

<!-- The table is written by scripts/readme-keys.js from public/keyboard-keys.js. -->

On a Mac, use `Cmd` for `Ctrl` unless the Mac column says otherwise. "–" means that the app has no such key there.

| Key | Mac | What it does | Where |
|-----|-----|--------------|-------|
| `Ctrl+Shift+P` | | Open or close the quick switcher | Everywhere, but not over a dialog |
| `Ctrl+Shift+J` | | Go to the next session that needs you | Everywhere, but not over a dialog |
| `Ctrl+Shift+A` | | Open or close **Waiting for you**: answer the open questions of all sessions | Everywhere, but not over a dialog |
| `Ctrl+Shift+S` | | Open or close **Since you were away**: what each session did since you last looked at it | Everywhere, but not over a dialog |
| `Ctrl+Shift+E` | | Open the saved prompts; close them again | Everywhere, but not over a dialog |
| `Ctrl+Shift+G` | | Show or leave the grid | Everywhere, but not over a dialog |
| `Ctrl+Shift+L` | | Open or close the list of the files last opened in this session | Everywhere, but not over a dialog |
| `Ctrl+Shift+N` | | New window | Everywhere, but not over a dialog |
| `Ctrl+Shift+T` | | New Scratch session, one that belongs to no project | Everywhere, but not over a dialog |
| `Ctrl+Shift+O` | | Move the current session to a new window | Everywhere, but not over a dialog |
| `Ctrl+Shift+[`, `Ctrl+Shift+]` | | Previous, next open session | Everywhere except the editors, where they fold |
| `Ctrl+Up`, `Ctrl+Down` | | Previous, next open session. In the grid: the card above, below | Everywhere except text fields and editors |
| `Ctrl+Left`, `Ctrl+Right` | | In a terminal: one word back, forward (Windows and Linux). Elsewhere: previous, next open session. In the grid: the card on that side | Everywhere except text fields and editors |
| `Alt+Left`, `Alt+Right`, side buttons of the mouse | `Option+Left`, `Option+Right` | Back, forward through the sessions and pages of this window. In the file panel: through its files | Keys: outside terminals and text fields. Mouse: everywhere, but not over a dialog |
| `F1` | same | Open or close Help | Everywhere, but not over a dialog. In a terminal the key goes to the program |
| `Ctrl+Shift+H` | | Open Help at the keys; close it again | Everywhere, but not over a dialog |
| `Ctrl++`, `Ctrl+-`, `Ctrl+0` | | Zoom in, zoom out, normal size | Everywhere |
| `F11` | `Ctrl+Cmd+F` | Full screen | Outside a terminal; Mac: everywhere |
| `Ctrl+R` | – | Reload the window. Sessions keep running | Outside a terminal |
| `Ctrl+Q` (Linux only) | `Cmd+Q` | Quit | Outside a terminal; Mac: everywhere |
| – | `Cmd+H`, `Option+Cmd+H` | Hide the app, hide the others | Everywhere |
| `Ctrl+Shift+D` | | Save a report on the terminal display and repaint it | Everywhere |
| `Ctrl+Shift+I` | `Option+Cmd+I` | Developer tools | Everywhere |
| `Shift+Enter` | same | New line | Terminal |
| `Ctrl+Enter` | – | Send now, without waiting for the current turn. In a plain terminal: new line | Terminal |
| `Ctrl+C` | | Copy the selected text. On Windows and Linux without a selection it goes to the program | Terminal |
| `Ctrl+V` | | Paste text, a picture, or the paths of copied files | Terminal |
| `Menu`, `Shift+F10` | same | Open the menu of the terminal at the cursor | Terminal |
| `Shift+PageUp`, `Shift+PageDown` | same | Scroll one page up, down | Terminal |
| `Esc`, or hold `Space` | same | Go to the program, and also stop the voice of Switchboard | Terminal |
| `Ctrl+mouse wheel` | same | Font size of the terminals | Over a terminal |
| `Ctrl+F` | | Find. In a list of files: in all files of the folder | Terminal, editors, diffs, files, message history |
| `Ctrl+F`, `/` | `Cmd+F`, `/` | Find a setting. `Enter` goes to the first one found | Settings |
| `Enter`, `Shift+Enter` | same | Next, previous match | Find fields |
| `Alt+Up`, `Alt+Down` | `Option+Up`, `Option+Down` | Previous, next message you wrote. With `Shift`: select up to there | Message history |
| `Ctrl+A` | | Select all loaded messages | Message history |
| `Up`, `Down`, `Home`, `End`, `PageUp`, `PageDown` | same | Choose a file or folder. Typed letters go to a name | The Files panel next to a terminal |
| `Enter`, `Right` | same | Open it. `Right`: folders only | The Files panel next to a terminal |
| `Left`, `Backspace` | same | Go to the folder above | The Files panel next to a terminal |
| `F5` | same | Read the folder again | The Files panel next to a terminal |
| `Esc` | same | Back to the terminal | The Files panel next to a terminal |
| `Up`, `Down`, `PageUp`, `PageDown` | same | Choose a file or line that was found | Find field of a list of files |
| `Enter` | same | Open it. The keyboard stays in the list | Find field of a list of files |
| `F5` | same | Search again | Find field of a list of files |
| `Menu`, `Shift+F10` | same | Open the file menu | Files tab of a project |
| `Up`, `Down`, `Home`, `End` | same | Go through sessions and folders. `Tab` goes to the buttons of a session | Sessions list |
| `Enter` | same | Open the session; open or close the folder | Sessions list |
| `Right`, `Left` | same | Open, close a folder; `Left` on a session goes to its folder | Sessions list |
| `Menu`, `Shift+F10` | same | Open the menu of the session or folder | Sessions list |
| `Esc` | same | Back to the session on screen | Sessions list |
| `Ctrl+S` | | Save | Editors, not diffs |
| `Ctrl+G` | | Go to line | Editors, inline diff |
| `Tab`, `Shift+Tab` | same | Indent more, less | Editors |
| `Ctrl+Shift+[`, `Ctrl+Shift+]` | `Option+Cmd+[`, `Option+Cmd+]` | Fold, unfold | Editors, diffs |
| `Ctrl+Alt+[`, `Ctrl+Alt+]` | `Ctrl+Option+[`, `Ctrl+Option+]` | Fold all, unfold all | Editors, diffs |
| `Ctrl+Z`, `Ctrl+Y` | `Cmd+Z`, `Cmd+Shift+Z` | Undo, redo | Editors, text fields |
| `Ctrl+X`, `Ctrl+C`, `Ctrl+V`, `Ctrl+A` | | Cut, copy, paste, select all | Editors, text fields |
| `N`, `P` | same | Next, previous change | Changes, on the Git tab of a project |
| `O` | same | Open the file at this change | Changes, on the Git tab of a project |
| `R` | same | Mark the file as reviewed, or take the mark off | Changes, on the Git tab of a project |
| `Up`, `Down` | same | Choose a commit | Git history |
| `Home`, `End` | same | First, last loaded commit | Git history |
| `Up`, `Down` | same | Choose a row | Quick switcher, saved prompts, recent files, menus, My messages |
| `Home`, `End` | same | First, last row | Menus, My messages |
| `Right`, `Left` | same | Open, close a submenu | Menus |
| `Enter`, `Space` | same | Press what has the keyboard | Rows, tabs, buttons, menus |
| `Enter` | same | Open or run the chosen row; confirm; save a name | Quick switcher; recent files; dialogs; name fields |
| `Ctrl+Enter` | | On **New session in …**: set the options first | Quick switcher |
| `Enter` | same | Put the prompt at the prompt of the session, into the field, or start with it | Saved prompts |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Send it too. In the New Session list: show the options first | Saved prompts |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Save | Scheduled task dialog, a saved prompt you edit |
| `Enter`, `Space` | same | Show the context of a session | Session table on the Tokens page |
| `Up`, `Down` | same | Previous, next session. `Tab` goes to its buttons | Waiting for you, Since you were away |
| `Tab`, `Shift+Tab` | same | Next, previous button or field | Dialogs, pages |
| `Esc` | same | Clear the search. In the empty box: go to the terminal | Search box of the lists |
| `Esc` | same | Close or cancel | Dialogs, menus, find fields, name fields, quick switcher, Settings, Help, message history, Processes, Git history, Changed files, Waiting for you, dragging a session, Since you were away |

An open dialog, the quick switcher and **Processes** keep most keys to themselves. The editors also have the default keys of CodeMirror.

## Download

Grab the latest release for your platform:

**[Download Switchboard](https://github.com/doctly/switchboard/releases/latest)**

- **macOS**: `.dmg` (Apple Silicon & Intel)
- **Windows**: `.exe` installer
- **Linux**: `.AppImage`, `.deb`, or `.pacman` (Arch/Manjaro)

## Prerequisites

- **Node.js** 22.12+
- **npm** 10+
- Platform build tools for native modules:
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`)
  - **Linux**: `build-essential`, `python3` (`sudo apt install build-essential python3`)
  - **Windows**: Visual Studio Build Tools with the C++ tools, and Python

## Development Setup

```bash
npm install        # also builds the native modules for Electron
npm start          # bundles CodeMirror and Mermaid and starts the app
npm test           # unit tests
npm run smoke      # starts the real app and checks the main things
```

- `npm run smoke` works on Windows and Linux. It uses temporary folders, invented sessions and a stand-in for Claude, and leaves screenshots. On Linux without a screen: `xvfb-run -a npm run smoke`.
- `npm run smoke -- --day` works a day with 30 sessions in 10 projects and 3 windows in about a minute, checks what must not get lost, and says how long each click took. Not part of CI.
- `npm run smoke -- --endurance 40` keeps 20 busy stand-in sessions in 3 windows for 40 minutes, does what a user does in a loop, and says what grows from round to round. Not part of CI.
- `npm run smoke -- --program dist/linux-unpacked/switchboard` checks a built app instead of the source folder. Delete `resources/app-update.yml` from that copy first, so that it looks for no update.
- `npm run electron-dev` keeps its data in `~/.switchboard-dev`, apart from the installed app. It needs a Unix shell. Elsewhere, set `SWITCHBOARD_DATA_DIR` yourself.
- `SWITCHBOARD_HOT_RELOAD=1` reloads the app when a file changes. A change to `main.js` restarts the app and ends its sessions.

## Building

All build commands bundle CodeMirror and Mermaid first, then invoke electron-builder.

```bash
# Current platform
npm run build

# Platform-specific
npm run build:mac         # DMG + zip (arm64 + x64)
npm run build:mac:arm64   # the same, arm64 only
npm run build:win         # NSIS installer (x64 + arm64)
npm run build:linux       # AppImage + deb + pacman (architecture of this computer)
```

Output goes to `dist/`.

The app gets the files that `build.files` in `package.json` names, and no others. `test/package-files.test.js` fails when the code loads a file that is not among them.

### Building on Arch / Manjaro

The `deb` and `pacman` targets are built via the `fpm` binary bundled by
electron-builder, which links against `libcrypt.so.1`. Arch ships `libxcrypt`
without that legacy ABI, so install the compat shim once:

```bash
sudo pacman -S libxcrypt-compat
```

`AppImage` builds without it.

The pacman package is published as **`switchboard-doctly`** rather than
`switchboard` because the Arch `extra` repo already ships a package named
`switchboard` (elementary OS's Pantheon Control Center). Renaming avoids the
file-conflict that would block installation alongside it. The app itself is
still called Switchboard everywhere users see it — only the package identity
changes. Uninstall later with `sudo pacman -R switchboard-doctly`.

## Releasing

Releases are driven by git tags:

```bash
git tag v0.1.0
git push origin v0.1.0
```

The GitHub Actions workflow builds for all platforms and creates a draft release on GitHub. Publish the draft by hand. You can also release from your computer:

```bash
npm run release   # builds + uploads to GitHub Releases
```

Set `GH_TOKEN` in your environment (a GitHub personal access token with `repo` scope).

## Auto-Updates

The installed app uses `electron-updater` to check the GitHub Releases of the repository named under `build.publish` in `package.json`, shortly after launch and every 4 hours. **Check for Updates** in **Global Settings** checks at once.

1. The app downloads an update in the background
2. A message appears when it is ready
3. **Restart** installs it now, **Later** at the next quit

When the program is replaced in another way while it runs (a package manager, a `git pull` in the source folder), one window says so and offers a restart. The title of the windows names the folder when the app runs from source or when a second installed copy is known. **Global Settings** always says which copy is running.

## Code Signing

For distribution, set these environment variables:

- **macOS**: `CSC_LINK` (p12 certificate) and `CSC_KEY_PASSWORD`, or sign via Keychain. For notarization: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`
- **Windows**: `CSC_LINK` and `CSC_KEY_PASSWORD` for EV/OV code signing
- Set `CSC_IDENTITY_AUTO_DISCOVERY=false` to skip signing (CI artifact builds)

The macOS build uses custom entitlements (`build/entitlements.mac.plist`) to allow JIT and unsigned memory execution, required by native modules (node-pty, better-sqlite3).

## Project Structure

```
main.js            Electron main process
preload.js         Context bridge (IPC bindings)
db.js              SQLite session cache & metadata
*.js               Other main process modules: sessions, windows, Git, schedules, tasks, tokens
harnesses/         What is specific to the Claude CLI: launch flags, transcripts, notifications
workers/           Worker threads that read transcripts and count tokens
public/            Renderer (HTML/CSS/JS)
scripts/           Build & postinstall scripts, smoke check, development tools
test/              Unit tests
test-support/      Helpers for the tests
docs/              Guides and examples
build/             Icons, entitlements, screenshots
.github/workflows/ Tests, builds and releases
```
