# Switchboard

One desktop app for all your Claude Code sessions.

Switchboard lists the Claude Code sessions of every folder on your computer. You can start, resume, fork and watch them there, in one window or in several. It runs on Windows, macOS and Linux, and uses the `claude` program that you have installed.

![Switchboard](build/screenshot.png)

## Download

**[Download Switchboard](https://github.com/doctly/switchboard/releases/latest)**

- **macOS**: `.dmg` (Apple Silicon & Intel)
- **Windows**: `.exe` installer
- **Linux**: `.AppImage`, `.deb`, or `.pacman` (Arch/Manjaro)

These are the releases of the upstream project, `doctly/switchboard`. They do not have everything that is described here. For that, run Switchboard from this source folder:

```bash
npm install        # also builds the native modules for Electron
npm start          # installs a released version if there is one, and starts the app
```

On Windows, `scripts/build-launcher.ps1` makes an icon for the taskbar that does what `npm start` does.

It needs macOS 13 or later on a Mac, Node.js 22.12+, npm 11.16+ (it comes with Node.js 24.18; an older one compiles better-sqlite3 and may fail) and the build tools for native modules:

- **macOS**: Xcode Command Line Tools (`xcode-select --install`)
- **Linux**: `sudo apt install build-essential python3`
- **Windows**: Visual Studio Build Tools with the C++ tools, and Python

## What you do every day

On a Mac, use `Cmd` for `Ctrl`.

1. **Start a session.** `Ctrl+Shift+B`: type what it is to do, choose the folder, press `Enter`. **+** on a folder starts one there.
2. **Go to a session.** Click it in the list, or press `Ctrl+Shift+P` and type a part of its name or folder. One that does not run is resumed.
3. **Answer what waits.** `Ctrl+Shift+A` lists every open question with its choices as buttons. `Ctrl+Shift+J` goes to the session that has waited longest.
4. **See what happened while you were away.** `Ctrl+Shift+S` shows what each session did since you last looked at it.
5. **Use a text again.** `Ctrl+Shift+E` puts a saved prompt, a command or a skill at the prompt of the session.
6. **Tell all of them something.** `Ctrl+Shift+Y` sends one message to all running sessions, each when it can take it.
7. **Look at what changed.** **Changed files** in the terminal header lists the files of a session. The **Changes** icon over the list has what is not committed in all your folders, and commits it.
8. **Watch several at once.** `Ctrl+Shift+G` shows the open sessions as a grid. `Ctrl+Shift+N` opens another window.
9. **Find an old conversation.** The box above the list finds words in all of them. **Message history** in the menu of a session shows one without starting it.
10. **Stop for today.** Quitting asks first when a session still works. The next start offers to reopen your sessions.

**Help** in the status bar, or `F1` outside a terminal, has every feature and all keys, with one search. Type a word for what you want, such as `queue` or `dark`.

## Everything else

- [A day with many sessions](docs/a-day-with-many-sessions.md): how to work with 10 to 20 sessions in three windows
- [Finding and sorting sessions](docs/finding-sessions.md): the list, filters, groups, search, labels and colors, tidying up
- [Starting, resuming and ending sessions](docs/starting-sessions.md): options, start sets, forks, handoffs, cloud sessions, copies, deleting
- [Writing to sessions](docs/writing-to-sessions.md): saved prompts, next messages, the menu of the terminal, model and effort, Remote Control
- [Seeing what needs you](docs/what-needs-you.md): notifications, setting aside, voice, usage limits, memory and CPU
- [Several windows and the session grid](docs/windows-and-grid.md): moving sessions, closing windows, full screen
- [Reviewing what sessions changed](docs/reviewing-changes.md): message history, changed files, commits, worktrees, several attempts, merging, staying up to date with main, pull requests
- [Notes](docs/notes.md): memory files, plans, handoffs and your own folders of notes in one list, the links between them, and their graph
- [Files beside the terminal, and IDE emulation](docs/files-and-ide.md): find and replace, files by hand, plans and memory files
- [Projects and tasks](docs/projects.md): folders, tracks, and the tasks of `tasks.json`
- [Scheduled tasks](docs/schedules.md): sessions that start at set times
- [Settings, keys and another computer](docs/settings.md): look, own keys, export and import, updates, the log
- [Keeping sessions over a quit or an update](docs/keep-running.md): how they go on while Switchboard is closed, and the limits
- [Changing the version, and going back](docs/upgrade.md), for a copy that runs from a source folder
- [Changing the colors](docs/customizing-colors.md), in French
- [Development, building and releasing](docs/development.md)

## Keyboard

These are the keys as they are at first. You can [change](docs/settings.md#keys) those that work everywhere in the app. `Ctrl+Shift+H` opens Help at the keys, from a terminal too.

<!-- The table is written by scripts/readme-keys.js from public/keyboard-keys.js. -->

On a Mac, use `Cmd` for `Ctrl` unless the Mac column says otherwise. "–" means that the app has no such key there.

| Key | Mac | What it does | Where |
|-----|-----|--------------|-------|
| `Ctrl+Shift+P` | | Open or close the quick switcher | Everywhere, but not over a dialog |
| `Ctrl+Shift+J` | | **Up next**: go to the session that has waited longest for you; when none needs you, to the one of this window that finished first and is not read | Everywhere, but not over a dialog |
| `Ctrl+Shift+A` | | Open or close **Needs you**: answer the open questions of all sessions | Everywhere, but not over a dialog |
| `Ctrl+Shift+S` | | Open or close **Since you were away**: what each session did since you last looked at it | Everywhere, but not over a dialog |
| `Ctrl+Shift+Y` | | Open or close **Message all sessions** | Everywhere, but not over a dialog |
| `Ctrl+Shift+E` | | Open the saved prompts, commands, skills and agents of the session; close them again | Everywhere, but not over a dialog |
| `Ctrl+Shift+B` | | Start a session: type what it is to do; close the field again | Everywhere, but not over a dialog |
| `Ctrl+Shift+F` | | Find a session: the list shows **All**, with the keyboard in the search box. Pressed there: back to **Active** and to the session on screen | Everywhere, but not over a dialog |
| `Ctrl+Shift+G` | | Show or leave the session grid | Everywhere, but not over a dialog |
| `Ctrl+Shift+L` | | Open or close the list of the files last opened in this session | Everywhere, but not over a dialog |
| `Ctrl+Shift+M` | | New session in the project or folder of the current one, with the usual settings | Everywhere, but not over a dialog |
| `Ctrl+Shift+N` | | New window | Everywhere, but not over a dialog |
| `Ctrl+Shift+T` | | New Scratch session, one that belongs to no project | Everywhere, but not over a dialog |
| `Ctrl+Shift+O` | | Move the current session to a new window | Everywhere, but not over a dialog |
| `Ctrl+Shift+[`, `Ctrl+Shift+]` | | Previous, next open session | Everywhere except the editors, where they fold |
| `Ctrl+Up`, `Ctrl+Down` | | Previous, next open session. In the grid: the card above, below | Everywhere except text fields and editors |
| `Ctrl+Left`, `Ctrl+Right` | | In a terminal: one word back, forward (Windows and Linux). Elsewhere: previous, next open session. In the grid: the card on that side | Everywhere except text fields and editors |
| `F6`, `Shift+F6` | same | From the terminal to the list of sessions and back. With the file panel open: to the next, previous of the three | Everywhere, but not over a dialog |
| `Alt+Left`, `Alt+Right`, side buttons of the mouse | `Option+Left`, `Option+Right` | Back, forward through the sessions and pages of this window. In the file panel: through its files | Keys: outside terminals and text fields. Mouse: everywhere, but not over a dialog |
| `Ctrl+Shift+X` | | Open or close **Agents**: what the agents of the current session do | Everywhere, but not over a dialog |
| `Ctrl+Shift+Q` | `Ctrl+Shift+Q` | Open or close **Ask the knowledge base**: a question, answered from your notes | Everywhere, but not over a dialog |
| `F1` | same | Open or close Help | Everywhere, but not over a dialog. In a terminal the key goes to the program |
| `Ctrl+Shift+H` | | Open Help at the keys; close it again | Everywhere, but not over a dialog |
| `Ctrl++`, `Ctrl+-`, `Ctrl+0` | | Zoom in, zoom out, normal size | Everywhere else |
| `Ctrl++`, `Ctrl+-`, `Ctrl+0`, `Ctrl+mouse wheel` | `Cmd++`, `Cmd+-`, `Cmd+0`, `Ctrl+mouse wheel` | Text size of files, previews and the message history | While the keyboard or the pointer is there |
| `F11` | `Ctrl+Cmd+F` | Full screen | Everywhere |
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
| `Ctrl+F` | | Find. In a list of files: in all files of the folder | Terminal, editors, diffs, files, message history, Agents |
| `Ctrl+F`, `/` | `Cmd+F`, `/` | Find a setting. `Enter` goes to the first one found, and saves what is typed into a field | Settings |
| `Enter`, `Shift+Enter` | same | Next, previous match | Find fields |
| `F5` | same | Read the page again. Your place in it stays | Message history, Stats, Notes |
| `Alt+Up`, `Alt+Down` | `Option+Up`, `Option+Down` | Previous, next message you wrote. With `Shift`: select up to there | Message history |
| `B` | same | Bookmark the message, or take the bookmark off | Message history |
| `N`, `P` | same | Next, previous bookmark | Message history |
| `Ctrl+A` | | Select all loaded messages | Message history |
| `Up`, `Down`, `Home`, `End` | same | Go through groups and files | Notes list |
| `Enter`, `Space` | same | Open the file; open or close the group | Notes list |
| `Right`, `Left` | same | Open, close a group; `Left` on a file goes to its group | Notes list |
| `Up`, `Down` | same | Go through the notes that a link can mean | List under a link of a note |
| `Up`, `Down`, `Left`, `Right` | same | Go to the next note on that side. `Home`: to the open one, or the one with the most links | Graph of the notes |
| `Enter` | same | Open the note. In the filter: go to the picture | Graph of the notes |
| `+`, `-`, `0` | same | Zoom in, zoom out, fit the picture to the window | Graph of the notes |
| `Up`, `Down` | same | Go from project to project. `Enter` opens the page of one | Projects |
| `Up`, `Down`, `Home`, `End` | same | Go through the agents and workflows. `Enter` shows the one that has the keyboard | List of agents |
| `Enter` | same | Ask. `Shift+Enter`: new line | Question field of Ask the knowledge base |
| `Up`, `Down`, `Home`, `End`, `PageUp`, `PageDown` | same | Go to a row. With `Shift`: choose up to there | Tidy up sessions |
| `Space` | same | Choose the session, or not | Tidy up sessions |
| `Ctrl+A` | | Choose all sessions that are shown, but none with a mark | Tidy up sessions |
| `Up`, `Down`, `Home`, `End`, `PageUp`, `PageDown` | same | Choose a file or folder. Typed letters go to a name | The Files panel next to a terminal |
| `Enter`, `Right` | same | Open it. `Right`: folders only | The Files panel next to a terminal |
| `Alt+Up`, `Left`, `Backspace` | `Option+Up`, `Left`, `Backspace` | Go to the folder above, up to the drive | The Files panel next to a terminal |
| `Ctrl+L` | | Type or paste the path of a folder or file to go to | The Files panel next to a terminal |
| `F5` | same | Read the folder again | The Files panel next to a terminal |
| `Esc` | same | Back to the terminal | The Files panel next to a terminal |
| `Up`, `Down`, `PageUp`, `PageDown` | same | Choose a file or line that was found | Find field of a list of files |
| `Enter` | same | Open it. The keyboard stays in the list | Find field of a list of files |
| `F5` | same | Search again | Find field of a list of files |
| `Ctrl+H` | `Option+Cmd+F` | Replace in the files of the folder | A list of files, and its find field |
| `Enter` | same | Replace the chosen match and go to the next. `Shift+Enter`: all in this file. `Ctrl+Enter`: all | Replace field of a list of files |
| `Menu`, `Shift+F10` | same | Open the file menu | Files tab of a project, the Files panel next to a terminal |
| `F2` | same | Rename the file or folder | Files tab of a project, the Files panel next to a terminal |
| `Delete` | `Delete`, `Cmd+Backspace` | Move it to the recycle bin, after a question | Files tab of a project, the Files panel next to a terminal |
| `Ctrl+X`, then `Ctrl+V` | | Move it to the chosen folder; `Esc` before that lets go of it. `Ctrl+V` alone copies in the files that were copied outside | Files tab of a project |
| `Ctrl+Z` | | Take back the last rename or move | Files tab of a project. In the Files panel next to a terminal: a rename |
| `Up`, `Down`, `Home`, `End` | same | Go through sessions and folders. `Tab` goes to the buttons of a session | Sessions list |
| `Alt+Up`, `Alt+Down` | `Option+Up`, `Option+Down` | Move the folder or the group of folders up, down. A session too, when the order is **By hand** (View menu). On top: a card within its project, or from the header the whole project | Sessions list |
| `Enter` | same | Open the session; open or close the folder. On the header of a project on top: its page | Sessions list |
| `Right`, `Left` | same | Open, close a folder; `Left` on a session goes to its folder | Sessions list |
| `Menu`, `Shift+F10` | same | Open the menu of the session or folder | Sessions list |
| `Esc` | same | Back to the session on screen | Sessions list |
| `Ctrl+S` | | Save | Editors, not the diffs of a session |
| `Ctrl+G` | | Go to line | Editors, inline diff |
| `Tab`, `Shift+Tab` | same | Indent more, less | Editors |
| `Ctrl+M` | `Shift+Option+M` | `Tab` goes to the next button; press it again and `Tab` indents. For once: `Esc`, then `Tab` | Editors |
| `Ctrl+D` | | Select the word, then the next same one too | Editors |
| `Alt+click`, `Ctrl+Alt+Up`, `Ctrl+Alt+Down` | `Option+click`, `Option+Cmd+Up`, `Option+Cmd+Down` | One more cursor: there, above, below. `Esc` leaves one | Editors |
| `Alt+drag` | `Option+drag` | Select a column | Editors |
| `Ctrl+/` | | Turn the lines into a comment, or back | Editors |
| `Alt+Up`, `Alt+Down` | `Option+Up`, `Option+Down` | Move the lines up, down. With `Shift`: copy them | Editors |
| `Ctrl+Shift+K` | | Delete the lines | Editors |
| `Ctrl+Shift+[`, `Ctrl+Shift+]` | `Option+Cmd+[`, `Option+Cmd+]` | Fold, unfold | Editors, diffs |
| `Ctrl+Alt+[`, `Ctrl+Alt+]` | `Ctrl+Option+[`, `Ctrl+Option+]` | Fold all, unfold all | Editors, diffs |
| `Ctrl+Z`, `Ctrl+Y` | `Cmd+Z`, `Cmd+Shift+Z` | Undo, redo | Editors, text fields |
| `Ctrl+X`, `Ctrl+C`, `Ctrl+V`, `Ctrl+A` | | Cut, copy, paste, select all | Editors, text fields |
| `Ctrl+click`, `F12` | `Cmd+click`, `F12` | Open the file that is named there, or at the cursor | Editors |
| `Ctrl+J` | | Go to symbol: a function, class or heading of the file. `Esc` goes back | Editors, previews |
| `F5` | same | Read the changes, the history or the worktrees again | Changes, Git tab of a project, Git history of a session |
| `N`, `P` | same | Next, previous change | Changes, also on the Git tab of a project |
| `F7`, `Shift+F7` | same | Next, previous change | A diff that a session shows next to its terminal |
| `O` | same | Open the file at this change | Changes, also on the Git tab of a project |
| `E` | same | Edit the file in its diff, at this line. `Esc` goes back | Changes, also on the Git tab of a project |
| `T` | same | Take back this change: the file gets the lines from before | Changes, also on the Git tab of a project |
| `R` | same | Mark the file as reviewed, or take the mark off | Changes, also on the Git tab of a project |
| `S` | same | Stage the file; take it out of the index again | Changes, also on the Git tab of a project |
| `Ctrl+Enter` | | Commit what is staged | Commit message in Changes |
| `Shift+Up`, `Shift+Down`, `Ctrl+Space`, `Ctrl+A` | `Shift+Up`, `Shift+Down`, `Ctrl+Space`, `Cmd+A` | Select up to a file, one more, all. `Escape` selects none | List of files in Changes |
| `Up`, `Down`, `Home`, `End` | same | Go through the files and folders. `Enter` shows a file | List of files in Changes |
| `Right`, `Left` | same | Open, close a folder; `Left` on a file goes to its folder | List of files in Changes, by folder |
| `Up`, `Down` | same | Choose a commit | Git history |
| `Home`, `End` | same | First, last loaded commit | Git history |
| `Up`, `Down` | same | Choose a row | Quick switcher, saved prompts, recent files, folders of the New session field, menus, My messages, Bookmarks, Set aside, files of Compare, Go to symbol |
| `Home`, `End` | same | First, last row | Menus, My messages, Bookmarks |
| `Right`, `Left` | same | Open, close a submenu; go through the colors. Typed letters go to an entry | Menus |
| `Shift+Enter` | same | Turn the filter round: all but those. With the mouse: `Shift`+click | Running, Pinned, Today and From a schedule in the View menu |
| `Enter`, `Space` | same | Press what has the keyboard | Rows, tabs, buttons, menus, the small window for answers |
| `Enter` | same | Open or run the chosen row; confirm; save a name | Quick switcher; recent files; Go to symbol; dialogs; name fields |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Start the sessions | Several attempts… |
| `Ctrl+Enter` | | On **New session in …**: set the options first | Quick switcher |
| `Enter` | same | Start the session and go there. In the folder field: take the folder | New session field |
| `Alt+Enter` | `Option+Enter` | Start the session with the text at its prompt, not sent | New session field |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Start the session and stay here | New session field |
| `Shift+Enter` | same | New line | New session field |
| `Up`, `Down` | same | Choose a file, folder, command or skill | List of files or commands in a text for Claude |
| `Enter` | same | Take it. Nothing is sent while the list is open | List of files or commands in a text for Claude |
| `Tab` | same | Take it; of a folder list what is in it | List of files or commands in a text for Claude |
| `Enter` | same | Put the prompt at the prompt of the session, into the field, or start with it | Saved prompts |
| `Enter` | same | Save the set, or its new name | Start sets |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Send it too. In the list for a new session: show the options first | Saved prompts |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Save | Scheduled task dialog, a saved prompt you edit, Next messages |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Start it. `Enter` makes a new line | New cloud session |
| `Ctrl+Enter` | same, or `Cmd+Enter` | Send the message to the ticked sessions | Message all sessions |
| `Enter`, `Space` | same | Show the context of a session | Session table on the Tokens page |
| `Up`, `Down` | same | Previous, next session. `Tab` goes to its buttons | Needs you, Since you were away |
| `1` to `9` | same | Go to the choice with that number. `Enter` sends it | Needs you, the small window for answers |
| `Up`, `Down`, `Page Up`, `Page Down` | same | Previous, next answer or button; previous, next session that waits | The small window for answers |
| `Left`, `Right`, `Home`, `End` | same | Previous, next, first, last value of the line or the bars | Plan usage |
| `Tab`, `Shift+Tab` | same | Next, previous button or field | Dialogs, pages |
| `Esc` | same | Clear the search. In the empty box: go to the terminal | Search box of the lists |
| `Backspace` | same | Search all sessions again, not one folder or project | The empty search box over the Sessions list |
| `Esc` | same | Close or cancel | Dialogs, menus, find fields, name fields, quick switcher, Settings, Help, message history, Processes, Git history, Graph of the notes, Changed files, Needs you, dragging a session, Since you were away, New session field, Message all sessions, the tasks of a session, the details of a session, Agents, Ask the knowledge base, the page of a project, all projects, Next messages, list of files or commands in a text for Claude, Export and Import of the settings, Replace, Go to symbol, the small window for answers |

An open dialog, the quick switcher and **Processes** keep most keys to themselves. The editors also have the default keys of CodeMirror.
