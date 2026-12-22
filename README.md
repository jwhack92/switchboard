# Switchboard

One desktop app for all your Claude Code sessions.

Switchboard lists the Claude Code sessions of every folder on your computer. You can start, resume, fork and watch them there, in one window or in several.

![Switchboard](build/screenshot.png)

More to read:

- [A day with many sessions](docs/a-day-with-many-sessions.md): how to work with 10 to 20 sessions in three windows
- [Reviewing what sessions changed](docs/reviewing-changes.md)
- [Scheduled tasks](docs/schedules.md)
- [Development, building and releasing](docs/development.md)
- [Changing the version, and going back](docs/upgrade.md), for a copy that runs from a source folder
- [Keeping sessions over a quit or an update](docs/keep-running.md): what is possible, and what is not built yet
- [Changing the colors](docs/customizing-colors.md), in French

## Sessions

- **The list** — Running and pinned sessions, and those that need you, stand under their folder. All others are behind **Older** at the end of the list, by folder. **View** above the list filters it and opens the session grid, a new window, the quick switcher and other lists. **+** starts a session in the Scratch folder, which belongs to no project, and the arrow beside it has the other ways to start one and **Add folder…**. A right-click on a session or a folder, or **⋯**, has everything else. With the keyboard: `F6` goes from the terminal to the list and back, `Up` and `Down` through it.
- **Filters** — **Running**, **Pinned** and **Today** in the View menu leave only these sessions in the list, and **Archived** adds the archived ones. `Shift`+click, or `Shift+Enter`, turns a filter round: **Not running** leaves all but the running ones. When there are sessions from a schedule, **More** has **From a schedule**, which can be turned round too.
- **All sessions of a folder** — The menu of a folder has **Stop all sessions…** while some run there, which names them and asks once, and **Archive all sessions…**. With the filter **Archived** in the View menu it also has **Unarchive all sessions**, with **Undo** afterwards. A worktree has a menu of its own: its sessions go on, and the question says how many. To bring back only some, choose them in **Tidy up sessions…**.
- **Grouping and order** — **Group and order** in the View menu groups the sessions by folder, by state (**Needs you**, **Working**, **Finished, not read yet**, **Idle**, **Set aside**) or not at all, and orders them by last use, by name or by hand. Without folders each row names its own. Under **By hand**, drag a session by the handle at its left, or press `Alt+Up` and `Alt+Down`; it stays in its group. Each window has its own choice. The session on screen, and the list while the mouse is on it, stay where they are when a state changes.
- **Closed sidebar** — A narrow strip shows a sign for each open session, with its state and the first letters of its name. A click goes there, and **+** starts a session in the Scratch folder. A line at its upper or lower end means that more signs are there; it has the color of an alarm if one of them needs you or broke. **Open sessions in the closed sidebar** in **Global settings** takes the strip away.
- **Groups of folders** — **Group…** in the menu of a folder puts it into a group with a name of your own, and so does dragging its header onto another folder. The header of a group says how many sessions run or need you in it; a click folds it, and its menu renames or dissolves it. Drag folders and groups into the order you want, or press `Alt+Up` and `Alt+Down`. In the order by name a group stands at its own name, and a star on one of its folders keeps it at the top. Grouped by state or not at all, the list shows no groups. They are the same in every window, folded or not, show in the Projects tab too, and the quick switcher finds folders by the name of their group. A worktree goes with its repository.
- **Names** — Names given in Claude Code are picked up. **Rename…** in the menu of a session changes its name, and so does a double-click on it, which also opens the session.
- **Search** — The box above the list finds words anywhere in your conversations, in any order, and shows the lines. **Tt** searches titles only. The start of a session ID, or a pull request such as `#123`, finds a session too.
- **Launch options** — **+** on a folder starts Claude, Claude with options, or a plain terminal. **Claude with options…** sets the permission mode, worktree, Chrome, model, effort, allowed tools, additional system prompt, additional folders and a pre-launch command. In a folder that is not in a git repository a session starts without the worktree, and the status bar says so. **Resume with options** on an old session offers the same, without the worktree. Defaults for some of these are in **Global settings**, and for one folder in **Folder settings…** in its menu.
- **Fork** — **Fork** in the menu of a session starts a new session that continues from the old one. The old one stays as it is.
- **Shells** — **Shell** in **Global settings** sets the shell for plain terminals, shell tasks and pre-launch commands. On macOS and Linux, Claude starts in it too. On Windows, `claude.exe` starts without a shell unless there is a pre-launch command.
- **Staying awake** — **Keep the computer awake while a session works** in **Global settings** is off at first. With it the computer does not go to sleep by itself until a minute after the last session has stopped or waits for you, and the status bar says **Kept awake**. The screen still turns off. It uses more battery.
- **Light or dark** — **Look** in **Global settings** is **Dark**, **Light** or **As the system says**. It changes all windows at once. Terminals with the theme **Switchboard Neutral** go along; any other **Terminal theme** stays as it is. **Terminal font**, its size and **Terminal line height** (1 to 1.6) stand beside it.
- **Full screen** — `F11` works everywhere, also in a terminal and in a previewed file. If a program there needs the key, take it from the app: a click on **None** beside **Full screen**, where the [keys](#keyboard) are set. The same goes for `F6`.
- **Quick switcher** — `Ctrl+Shift+P` lists all sessions. Type part of a name, folder or project and press Enter. If another window shows the session, that window comes to the front. Typed text also finds projects and folders (**New session in …**) and what the app can do now, such as **Rename this session** or **Open Stats**. What you picked before comes first in its group. The global settings are in it too, by their names.
- **New session field** — `Ctrl+Shift+B`, **New session with a first message…** beside the **+**, or the field on the page without a session, starts a session with its first message: type what it is to do and press `Enter`. The folder beside it is the one you started in last; type a few letters there to find another. It starts with the settings that **+** uses. `Ctrl+Enter` starts it and leaves the view as it is. `Shift+Enter` makes a new line. A pasted picture becomes a file, and its path is in the text. `@` lists files, `/` commands. The text stays in the window until a session has started with it.
- **Back and forward** — The side buttons of the mouse, `Alt+Left` and `Alt+Right`, or **More** in the View menu go back to the session or page you looked at before in this window, and forward again. A session that has ended or moved to another window is skipped.
- **Needs you** — `Ctrl+Shift+A`, the count in the status bar, or **Needs you** in the View menu lists the sessions of all windows that wait for your answer, the longest wait first. Each shows its question and its choices as buttons. A press sends that number, but only if the session still shows the same question. Questions that are long, want text or cannot be read for certain have only **Open**.
- **Message all sessions** — `Ctrl+Shift+Y`, or **Message all sessions…** beside the **+**, sends one text to all running Claude sessions of all windows, or to the ones you leave ticked. Each gets it when it can be typed safely. A session that works gets it at once, and Claude Code takes it up as a message you type meanwhile. One that asks something gets it after your answer, and one with text at its prompt after that text is gone. Until then **✉ 2 waiting** over the list of sessions counts them. A click shows what became of each copy, and **Cancel** takes back one that still waits. A text that starts with `/`, `!`, `#` or `&`, or is only `exit` or `quit`, is not sent. What still waits when you quit is not sent later.
- **Since you were away** — `Ctrl+Shift+S`, or the View menu, shows what each session of all windows did since you last looked at it: waiting with its question, failed, done or still working, how long it worked, what it said last, and the files it changed. A click on the name goes to the session, a click on the files to their changes, and **Mark all as seen** empties the list. A session counts as looked at while it is on screen and you use the window. When you come back after more than 10 minutes and something finished or waits, one line in the status bar offers the list, in one window only. Nothing is sent anywhere for it.
- **Files and commands while you type** — In the New session field, the first message of the New session dialog, a saved prompt you edit, **Several attempts**, **Next messages** and **Message all sessions**, `@` lists the files and folders of the folder the text is for: a few letters of the name are enough, what was changed last comes first, and ignored files are left out. `/` at the very start lists the commands and skills of Claude Code, of you and of that folder; a message to all sessions cannot be a command, so not there. `Up` and `Down` choose, `Enter` takes one and sends nothing, `Tab` goes into a folder. Files pasted or dropped there become `@path`.
- **Saved prompts** — `Ctrl+Shift+E`, or **Saved prompts** in the status bar, lists texts you use often. `Enter` puts one at the prompt of the session on screen, `Ctrl+Enter` sends it too. Nothing is typed while the session works or asks something. **Edit list…** is where you add, sort, import and export them, for all folders or for one. `{project}`, `{folder}`, `{branch}`, `{date}` and `{clipboard}` are filled in, `{?Which file?}` asks you first. The **+** menu, the New session dialog and the scheduled task dialog offer the same list.
- **Next messages** — **Next messages…** behind **…** in the terminal header, in the menu of a session, or the quick switcher, holds a list of messages for one session: up to 50, each with up to 20,000 characters. The first goes when the running turn has ended and the prompt is empty, the next when the turn after that has ended, and so on, also while another session is on screen. (What you type while Claude works is mixed into the running turn; this list is for what comes after it.) The list pauses, and says why, when a turn is stopped with `Esc`, ends with an error or at a usage limit, when the session ends, and when it gets a new ID, by `/clear` or **Continue in new session** for example. It outlasts a restart of the app and is paused then too: only **Go on** starts it again. **Send now** sends one message out of its turn. The last three that were sent stay listed with their time.
- **Commands, skills and agents** — The same list has what can be typed into the session on screen: the commands of Claude Code, and the commands, skills and agents of you, of the project and of the plugins that are on, each with its description. Any word of it finds one; `/` shows only commands and skills, `@` only agents. `Enter` puts it at the prompt if nothing stands there and no question is open, and never sends it. The files are read each time the list opens. The commands of Claude Code itself come from its documentation of December 2026, so another version may not know each of them.
- **Menu of the terminal** — A right click, or `Shift+F10`, offers what can be done now: copy, copy without the line breaks a program made at the edge, paste, find, search the selection in all sessions, open the link or file under the pointer, put the selection at the prompt of another session in this window, scroll to the end, and clear the scrollback. A program that uses the mouse gets the right click itself, and with `Shift` held nothing opens; the keys work there too.
- **Suggested commands** — When Claude suggests a command such as `! gcloud auth login`, it is a link in the terminal. A click puts it at the prompt and does not send it: read it, then press `Enter`. `Ctrl+click` sends it too, if it stands on one row. **Put the suggested command at the prompt** in the quick switcher does the same with the keyboard. In the message history, code blocks of a shell language have a **Put at the prompt** button. A command with several lines or hidden characters is refused, and a note says why.
- **Model and effort** — a button in the terminal header says which model and effort a session uses. A click changes them: choose a model by its short name, by the exact name of one you have used, or type another. It is also under **More** in the menu of a session (on a card of the grid, behind **…** or a right click), in the quick switcher (`Model: Opus`), and in **Message all sessions** for the ticked ones. Switchboard types `/model` or `/effort` for you, only at an empty prompt; while the session works the choice waits until its turn has ended, and the same menu takes it back. Then it says whether Claude Code took it. Claude Code keeps the choice as the default for new sessions too, except **Max**. The effort is shown only when it was chosen at the start of the session or with `/effort` since.
- **Remote Control** — **Turn on Remote Control** under **More** in the menu of a session, or in the quick switcher, puts `/remote-control` at its prompt; `Enter` sends it. While Claude Code shows the session as connected, its row and the terminal header have a mark, and the menus offer **Open in the browser** and **Copy link**. The mark is read from the line under the input box, within some seconds and while the session does not work. In the fullscreen mode of Claude Code that line is not there, so no mark is shown.
- **Message history** — **Message history** on a session shows its conversation without starting it. **Find** searches all of it. A link at an agent call opens the conversation of that agent, and **Back** returns. A button on each message and code block copies it, **My messages** lists what you wrote, and **Export** saves the conversation or the selected part as a Markdown file. Mermaid diagrams are drawn, here and in the preview of Markdown files. **B** sets a bookmark on a message, with a note if you want one; **Bookmarks** lists them.
- **Changed files** — A button in the terminal header, and in the right-click menu of a session, lists the files the session and its agents changed or read. When a turn changed files, the header says how many. [More about it](docs/reviewing-changes.md)
- **Work of this session** — **Work of this session**, behind **…** in the terminal header and in the menu of a session, opens one page about what the session left behind: whether anything is only on this computer, its commits, files and branches in each repository, its pull requests, open tasks and agents, and what it said last. **Copy as text** gives the same as short Markdown. [More about it](docs/reviewing-changes.md#one-session-what-it-left-behind)
- **State of pull requests** — Off at first: turn on **State of pull requests** in **Global settings**. The row of a session, its menu and the terminal header then say whether its pull requests on GitHub are open or merged, what their checks say, and how many comments are new. When checks failed, **Ask the session to repair it** puts a message at its prompt; you send it. It is asked through [gh](https://cli.github.com), the program of GitHub, with your own sign-in.
- **Context handoff** — A meter in the terminal header shows how full the context of a session is. **Hand off** asks the session to write down what the next one has to know, and **Continue in new session** starts one that reads it, with the options, the labels and the pin of the old one. This needs a hook for Claude Code, `ctx-handoff`, which is not part of this repository. Its limits are in **Folder settings**. The details of a session that does not run say how full its context was at the end, also without that hook.
- **Runs elsewhere** — A session that runs in another terminal or editor has the mark **elsewhere**, and one in the background service of Claude Code the mark **background**. Switchboard asks before it opens such a session a second time.
- **Labels** — **Labels…** under **More** in the menu of a session gives it a few short words. `label:word` in the search box finds them, and so does **Labels** under **More** in the View menu.
- **Colors** — **Color** under **More** in the menu of a pinned session, and in the menu of a folder, gives it one of eight colors. A thin mark shows it in the list, the grid, the terminal header and the quick switcher, and a colored circle stands in front of the title of the window. Its name is in the tooltip. The color goes where the pin goes.
- **Kept copies** — Claude Code deletes a transcript that nobody has used for 30 days (its setting `cleanupPeriodDays`). Switchboard copies pinned sessions, and those with **Keep a copy** under **More** in their menu, before that. When the original is gone the row stays: a click reads the copy, and **Put back** gives it to Claude Code again. **Settings → Sessions** says what is set and how much space the copies may use.
- **Scripted runs** — Runs of `claude -p` and of the Agent SDK are not in the list of sessions, in the quick switcher or in a search. When there are any, **More** in the View menu has a line that shows them. A pinned one stays in the list, and so does one that somebody has gone on with in a terminal.
- **After a restart** — A bar offers to reopen the Claude sessions of the last run, in the windows they were in. **Reopen last sessions at startup** in **Global settings** makes this automatic or turns it off. A plain terminal comes back when you gave it a name, a pin or a color: as a new shell in its folder. What ran in it does not.
- **Start sets** — Save the sessions that are open as a set with a name, and start all of them with one click: **Start sets**, beside the **+**, or the quick switcher. What runs already is only shown. **Start a set with the app** in **Global settings** does it at every start.
- **Log** — **Global settings**, **Updates and log**, says how large the log is, up to 8 MB, and shows its file. **Write more detail until the app closes** holds at once in every window and is off again after a restart: use it before you repeat a fault. The log has the names of files, folders and scheduled tasks in it, and not what you type or what a session prints. Only a scheduled run that failed without a window leaves its last words there.
- **Before quitting** — When quitting would stop a session that works or waits for your answer, a terminal with a running program or a task, or would lose text that is not saved, one question names them first. **Ask before quitting** in **Global settings** turns it off.

## Projects

The Projects tab puts folders, sessions, a plan, files and Git of one project on one page. Tracks divide the sessions of a project. **Attach folder…** under **More** in the menu of a project adds a folder, as it is or as a new Git worktree. A project can be set aside: it leaves the list until a time you choose, or until one of its sessions needs you.

## Start again and delete

What you choose for a session in the start dialog, such as the permission mode, the model or more folders, is used again when you start it from its row. **Started with** in its menu shows it, and **Resume with options…** changes it. Everything you did not choose follows the settings.

**Delete for good…** in the menu of an archived session moves its conversation to the recycle bin. Your project files stay.

## Cloud sessions

**New cloud session…**, in the menu beside the **+** above the session list and behind the **+** of a folder, starts a [cloud session of Claude Code](https://code.claude.com/docs/en/claude-code-on-the-web) with your text, on the repository of that folder. If Claude Code cannot get the repository from GitHub, it uploads it from your computer, with changes to tracked files that are not committed.

**Cloud sessions**, under **More** in the View menu or in the quick switcher, lists those the app knows: started or attached to here, added by a link, or reported in a session by a tool of Claude Code. Claude Code has no command that lists all of them with their state; a button opens claude.ai/code, where they are.

- **Attach** shows one in a terminal here. Claude Code offers that only to some accounts, and says so in the terminal.
- **Take it over here…** goes on with a copy of the conversation in a new session on your computer. The folder has to be a clone of the same repository, without uncommitted changes.
- **Remove from this list** leaves the session itself alone.

This needs Claude Code signed in with a claude.ai account.

## Tidy up sessions

**Tidy up sessions…** under **More** in the View menu above the session list, or in the quick switcher, lists all sessions that do not run, those in the archive, of hidden folders and of `claude -p` too, with their last use, messages and size on disk. Click a column to sort by it. The filters show only archived ones, those not used for 1 to 12 months, with fewer than 3 messages, whose folder is gone, or that a program started.

Choose rows with a click, `Shift` and a click, or `Space` and the arrow keys; `Ctrl+A` chooses all that are shown. A session that is pinned, has a label, or that a project, a scheduled task or the history of another session points to has a mark. `Ctrl+A` and `Shift` leave it out: choose it by its own row. For links, only the beginning of each history is read.

**Archive** and **Take out of the archive** can be undone with one click. **Delete for good…** takes only archived sessions, asks once for all of them, and moves them to the recycle bin. A session that was used, pinned or labeled in the meantime, or runs again, stays. A long run can be stopped, and at its end the page says what was not done, and why. Closing the page stops it too.

## Several windows

`Ctrl+Shift+N`, or **New window** in the View menu above the session list, opens another window. All windows share the same sessions, and each running session is shown in one window at a time. In a window that has not had the keyboard for a minute, or that is covered, the moving signs stand still, which saves processor time; what they say goes on.

To move a running session, drag the handle at the left of its row, its grid card header or the terminal header. Drop it on another window, or outside all windows to give it a new one. A right-click on the handle lists the windows. A click on a session that another window shows brings it to this one.

Closing one of several windows does not end its sessions. The status bar of the others offers **Open the window again** for 20 seconds, and later the quick switcher has **Open the closed window again**: the window comes back with all its sessions that still run. On Windows and Linux, closing the last window quits the app and ends all sessions.

## Session grid

`Ctrl+Shift+G`, or **Session grid** in the View menu above the session list, shows all sessions open in this window at once, in the order of their folders. The folders have headings when that costs no space.

![Session Grid](build/screenshot-grid.png)

Every card holds the full terminal of its session, a status dot and the time of the last activity. Click a card header to focus it. Double-click it to go back to the single terminal of that session.

**Mark all as read**, over the cards, takes the mark of a finished turn from all of them; **Undo** in the status bar brings it back. **Stop all that are shown…** stops the sessions in the grid after one question, which names them.

The grid stays on when a window reloads, but not after a restart of the app.

## Status and notifications

![Status Notifications](build/screenshot-notifications.png)

- **Needs you** — A session that asks a question or wants a permission says **needs you** in every window until you answer, and the taskbar button of its window flashes for a few seconds if you are not in that window. The line above the list counts these sessions; click it to go to the next one.
- **Up next** — `Ctrl+Shift+J` goes to the session that has waited longest for you, the next one the time after. When none needs you, it goes to those of this window that finished and that you have not read, in the same order. A window does not know what is unread in another one.
- **Set aside** — **Set aside…** in the menu of a session, or in the quick switcher for the session on screen, is for a question that can wait: for an hour, until tomorrow, until a time you pick, or until the session does something new. Until then the session is in no count, not in **Needs you**, and has no notifications and no voice. Its row stays in the list and says until when. A new question brings it back sooner, unless you turn that off in the box. **Bring back** in the same menu, or on the row, ends it at once. It outlasts a restart of the app.
- **Working, finished and broken** — The sign in front of a session shows whether it works, has finished and was not looked at yet, or ended with an error. Rest the pointer on a session for its details: among them the folder it works in, when that is another one than it stands under, and the memory its programs use.
- **Outside this window** — A mark says that another window shows the session, that it runs in another program, or that it works or asks in the background.
- **Outside the app** — **Notify when a session needs you** and **Notify when a session finishes** in **Global settings** turn on system notifications; both are off at first. Click one to go to the session. There is none for a session you are looking at, for a muted or archived one, or for one in a project that is set aside. The app's taskbar icon counts the sessions that need you, unless **Count on the taskbar button** is off.
- **From other programs** — **Key that works everywhere** and **Icon in the notification area** in **Global settings** are off at first. Click the field and press the key you want. In another program it brings up the session that has waited longest for you, the next one the time after, or the quick switcher when none waits. Pressed in Switchboard, it takes you back to that program. The icon says how many sessions need you, a click on it goes to the next one, and its menu lists the sessions that need you or work, with **New session…** and **Quit**. Closing the last window still quits the app, except on macOS.
- **Voice** — Click **Voice off** in the status bar to have replies and alerts read aloud, in every window. Several sessions are heard one after the other. **Global settings** has the voice, the speed and what is spoken.

## Files beside the terminal, and IDE emulation

**Files** in the terminal header browses the folder of a session in a panel next to the terminal. The field above the list finds files by a few letters of their name and words in the files of the whole folder; ignored files are left out in a Git repository. The arrows beside it (`Ctrl+H`) open a second field that replaces what was found: one match, all of a file, or all, each shown with the new text beside the old one. A file that changed since the search is left as it is and named, text that is not saved is changed in its editor, and **Undo** takes a replace back. In an open file, `Ctrl+J` lists its functions, classes and headings to go to. File links and full file paths in the terminal output open there too.

The **Files** tab of a project shows the project folder with an editor beside it, and is the place to change files by hand:

- **New file** and **New folder** go into the chosen folder. `F2` renames in the row, and a name that Windows does not allow is said while you type.
- Drag a file or folder onto a folder to move it, or use `Ctrl+X` and `Ctrl+V`. `Ctrl+Z` takes back the last rename or move. An open file follows its new name and keeps unsaved text.
- Drop files from Explorer on a folder to copy them there.
- `Delete` moves to the recycle bin, after a question that says how many files are in a folder and which text is not saved.

Nothing there replaces a file: when a name is taken you are told, and choose. Nothing leaves the project folder, also not through a link.

![IDE emulation](build/screenshot-ide.png)

Switchboard can also act as an IDE for Claude: a file change that Claude proposes appears as a diff that you can edit, accept or reject. **Side by side** and **Inline** switch between two views; in the inline one you can accept or reject single chunks, then accept the result. When the file changes on disk meanwhile, a bar above the diff says so.

This is off by default: turn on **IDE emulation** in **Global settings**. It applies to sessions started after that. Leave it off to let Claude use your own editor, such as VS Code or Cursor.

## Git

- **Changes** — On the Git tab of a project: the branch, the changed files and their diffs, and which session changed each file. A file can be staged, taken back, and marked as reviewed, and what is staged can be committed. [More about it](docs/reviewing-changes.md)
- **History** — Another view of the Git tab, and a button in the terminal header. It shows the commit graph, the files of a commit and their diffs. `Ctrl`+click (`Cmd`+click) a second commit to compare two.
- **Several attempts** — For a hard task, two to four sessions try the same text, each in a worktree with a branch of its own, with the model and effort you choose for each. They stand together under the name of the task. **Compare** shows them beside each other, and **Keep this one** stops the others. Nothing is merged or pushed. [More about it](docs/reviewing-changes.md#several-attempts-at-one-task)
- **Worktrees** — The third view of the Git tab. It lists the worktrees of the repository with their sessions and what is not committed or pushed in each, makes new ones, and removes those that nothing is lost with. **Merge into…** brings the branch of one into another branch, after it has shown the commits, the files and whether they fit. [More about it](docs/reviewing-changes.md)
- **In the browser** — A right-click on a project, or on a folder in the Sessions tab, opens the repository in the browser when its origin is on GitHub, GitLab or Bitbucket.
- **Not merged yet** — A card on the Overview of a project: the branches with commits that are not in the main branch, newest first, and the session that made the last commit where that is known.

## Scheduled tasks and tasks

- **Scheduled tasks** — **New scheduled task…** in the menu of a folder, or **Scheduled tasks** on the page of a project, starts sessions with a saved prompt at set times, from every 15 minutes to every week, while Switchboard is running. **Scheduled tasks** under **More** in the View menu shows what became of the last runs. After **Stop scheduled tasks** in the status bar, which has it once there is a scheduled task, none starts until you press **Resume**. [More about it](docs/schedules.md)
- **Tasks** — **Tasks…** in the menu of a folder runs the tasks from `.vscode/tasks.json` and keeps their output. Switchboard shows the commands and asks before the first run, and again when they change.

## Plans, agent files and stats

- **Plans** — View and edit the plan files in `~/.claude/plans`.
- **Agent files** — View and edit `CLAUDE.md`, memory files and other Markdown files that Claude uses, global and per folder.
- **Plan usage** — Click the usage in the status bar: every limit of your plan, how much is left, when it begins anew and whether it lasts at your pace; and which sessions, projects and models used the most today, in five hours and in the week. The status bar says when a limit will be full before it begins anew. Sessions that stopped at a limit are listed there and can go on by themselves when it is over.
- **After a usage limit** — When the limit is over, a notice says how many sessions it stopped, with **Continue all** and **Choose…**. One session gets “continue” first, and the others follow when it works. To let a session go on by itself, use **Go on after** in its menu, or turn on **Go on by itself after a usage limit** in Settings for all of them. A click on the mark in its row takes that back.
- **Stats** — **Activity** shows a heatmap of your activity and your usage limits. **Tokens** counts tokens per folder and day, per model and per session. Click a session to see how its context grew.

## Processes

**Processes** in the status bar lists the running sessions of every window with the memory, CPU and number of processes each one uses, the heaviest first. A row opens into its processes, and **Stop** stops a session. Memory that processes share is counted in each of them; CPU is a share of the whole computer (100% is every core busy). Beside the button stands the memory of all of them together, read every 30 seconds, and a hint when the computer has less than 10% free (not on a Mac).

## Settings

The gear above the session list opens **Global settings**. `Ctrl+F` or `/` goes to the filter, which knows other names too: **zoom** finds **Text size**. The names of the groups lead to them. A setting that differs from its default says so, and **Reset** puts it back; it counts once you save. In **Folder settings**, a ticked **Use global default** shows the global value, and what the folder has of its own is marked. `Esc` empties the filter, then closes the page.

### Another computer

**Export to a file** in **Global settings** writes what you choose into one JSON file that you can read: settings, looks, keys, saved prompts, groups of folders, stars, colors and order, folder settings and scheduled tasks. The dialog names what stays out. Whatever looks like a password or a token is never in it, nor are the values of environment variables, sessions, transcripts or start sets. It also says when the paths of your folders are in it.

**Import from a file** in **Global settings** shows what is new or different before anything is changed, with a tick for each. It adds and changes, and deletes nothing. Folders often have another path on the other computer: a table shows where each one is here, with a guess that you can correct, and what has no folder here is left out and named. A setting that takes away a protection, such as skipped permissions or a command before each session, says so and is not ticked at first. Scheduled tasks are switched off until you turn them on. **Undo the last import** in **Global settings** puts back what was there, also after a restart; what you changed since stays.

## Help

**Help** in the status bar, or `F1` outside a terminal, lists what is new and all keys, with one search over both. **Show me** opens the place an entry is about. A dot at the button means that an update brought entries you have not seen.

`Ctrl+Shift+H` opens Help at the keys, from a terminal too. So does **All keys** in **Global settings**, and **Keyboard shortcuts** in the quick switcher.

## Keyboard

You can change the keys that work everywhere in the app: **Global settings**, **Keys**. Click a row and press the new key; **Default** and **None** stand beside it. A key that another action, the terminal or the system needs is refused, with the name of who has it, and one that Claude Code or an editor uses is only taken after a warning. A change works at once in every window, and Help, menus and tooltips show it. The table below has the keys as they are at first.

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
| `Ctrl+F` | | Find. In a list of files: in all files of the folder | Terminal, editors, diffs, files, message history |
| `Ctrl+F`, `/` | `Cmd+F`, `/` | Find a setting. `Enter` goes to the first one found | Settings |
| `Enter`, `Shift+Enter` | same | Next, previous match | Find fields |
| `Alt+Up`, `Alt+Down` | `Option+Up`, `Option+Down` | Previous, next message you wrote. With `Shift`: select up to there | Message history |
| `B` | same | Bookmark the message, or take the bookmark off | Message history |
| `N`, `P` | same | Next, previous bookmark | Message history |
| `Ctrl+A` | | Select all loaded messages | Message history |
| `Up`, `Down`, `Home`, `End` | same | Go through the agents. `Enter` shows the conversation of one | List of agents |
| `Up`, `Down`, `Home`, `End`, `PageUp`, `PageDown` | same | Go to a row. With `Shift`: choose up to there | Tidy up sessions |
| `Space` | same | Choose the session, or not | Tidy up sessions |
| `Ctrl+A` | | Choose all sessions that are shown, but none with a mark | Tidy up sessions |
| `Up`, `Down`, `Home`, `End`, `PageUp`, `PageDown` | same | Choose a file or folder. Typed letters go to a name | The Files panel next to a terminal |
| `Enter`, `Right` | same | Open it. `Right`: folders only | The Files panel next to a terminal |
| `Left`, `Backspace` | same | Go to the folder above | The Files panel next to a terminal |
| `F5` | same | Read the folder again | The Files panel next to a terminal |
| `Esc` | same | Back to the terminal | The Files panel next to a terminal |
| `Up`, `Down`, `PageUp`, `PageDown` | same | Choose a file or line that was found | Find field of a list of files |
| `Enter` | same | Open it. The keyboard stays in the list | Find field of a list of files |
| `F5` | same | Search again | Find field of a list of files |
| `Ctrl+H` | `Option+Cmd+F` | Replace in the files of the folder | A list of files, and its find field |
| `Enter` | same | Replace the chosen match and go to the next. `Shift+Enter`: all in this file. `Ctrl+Enter`: all | Replace field of a list of files |
| `Menu`, `Shift+F10` | same | Open the file menu | Files tab of a project |
| `F2` | same | Rename the file or folder | Files tab of a project |
| `Delete` | `Delete`, `Cmd+Backspace` | Move it to the recycle bin, after a question | Files tab of a project |
| `Ctrl+X`, then `Ctrl+V` | | Move it to the chosen folder; `Esc` before that lets go of it. `Ctrl+V` alone copies in the files that were copied outside | Files tab of a project |
| `Ctrl+Z` | | Take back the last rename or move | Files tab of a project |
| `Up`, `Down`, `Home`, `End` | same | Go through sessions and folders. `Tab` goes to the buttons of a session | Sessions list |
| `Alt+Up`, `Alt+Down` | `Option+Up`, `Option+Down` | Move the folder or the group of folders up, down. A session too, when the order is **By hand** (View menu) | Sessions list |
| `Enter` | same | Open the session; open or close the folder | Sessions list |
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
| `N`, `P` | same | Next, previous change | Changes, on the Git tab of a project |
| `F7`, `Shift+F7` | same | Next, previous change | A diff that a session shows next to its terminal |
| `O` | same | Open the file at this change | Changes, on the Git tab of a project |
| `E` | same | Edit the file in its diff, at this line. `Esc` goes back | Changes, on the Git tab of a project |
| `T` | same | Take back this change: the file gets the lines from before | Changes, on the Git tab of a project |
| `R` | same | Mark the file as reviewed, or take the mark off | Changes, on the Git tab of a project |
| `S` | same | Stage the file; take it out of the index again | Changes, on the Git tab of a project |
| `Ctrl+Enter` | | Commit what is staged | Commit message in Changes |
| `Shift+Up`, `Shift+Down`, `Ctrl+Space`, `Ctrl+A` | `Shift+Up`, `Shift+Down`, `Ctrl+Space`, `Cmd+A` | Select up to a file, one more, all. `Escape` selects none | List of files in Changes |
| `Up`, `Down`, `Home`, `End` | same | Go through the files and folders. `Enter` shows a file | List of files in Changes |
| `Right`, `Left` | same | Open, close a folder; `Left` on a file goes to its folder | List of files in Changes, by folder |
| `Up`, `Down` | same | Choose a commit | Git history |
| `Home`, `End` | same | First, last loaded commit | Git history |
| `Up`, `Down` | same | Choose a row | Quick switcher, saved prompts, recent files, folders of the New session field, menus, My messages, Bookmarks, Set aside, files of Compare, Go to symbol |
| `Home`, `End` | same | First, last row | Menus, My messages, Bookmarks |
| `Right`, `Left` | same | Open, close a submenu | Menus |
| `Shift+Enter` | same | Turn the filter round: all but those. With the mouse: `Shift`+click | Running, Pinned, Today and From a schedule in the View menu |
| `Enter`, `Space` | same | Press what has the keyboard | Rows, tabs, buttons, menus |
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
| `1` to `9` | same | Go to the choice with that number. `Enter` sends it | Needs you |
| `Left`, `Right`, `Home`, `End` | same | Previous, next, first, last value of the line | Plan usage |
| `Tab`, `Shift+Tab` | same | Next, previous button or field | Dialogs, pages |
| `Esc` | same | Clear the search. In the empty box: go to the terminal | Search box of the lists |
| `Backspace` | same | Search all sessions again, not one folder or project | The empty search box over the Sessions list |
| `Esc` | same | Close or cancel | Dialogs, menus, find fields, name fields, quick switcher, Settings, Help, message history, Processes, Git history, Changed files, Needs you, dragging a session, Since you were away, New session field, Message all sessions, the tasks of a session, Agents, Next messages, list of files or commands in a text for Claude, Export and Import of the settings, Replace, Go to symbol |

An open dialog, the quick switcher and **Processes** keep most keys to themselves. The editors also have the default keys of CodeMirror.

## Download

**[Download Switchboard](https://github.com/doctly/switchboard/releases/latest)**

- **macOS**: `.dmg` (Apple Silicon & Intel)
- **Windows**: `.exe` installer
- **Linux**: `.AppImage`, `.deb`, or `.pacman` (Arch/Manjaro)

These are the releases of the upstream project, `doctly/switchboard`. They do not have everything that is described here. For that, run Switchboard from this source folder:

```bash
npm install        # also builds the native modules for Electron
npm start          # bundles CodeMirror and Mermaid and starts the app
```

It needs Node.js 22.12+, npm 10+ and the build tools for native modules:

- **macOS**: Xcode Command Line Tools (`xcode-select --install`)
- **Linux**: `sudo apt install build-essential python3`
- **Windows**: Visual Studio Build Tools with the C++ tools, and Python

Tests, installers and releases are in [Development, building and releasing](docs/development.md).

## Updates

The installed app looks for a new version shortly after launch and every 4 hours, and downloads it in the background. A message appears when it is ready: **Restart** installs it now, **Later** at the next quit. **Check for updates** in **Global settings** checks at once.

When the program is replaced in another way while it runs (a package manager, a `git pull` in the source folder), one window says so and offers a restart. The title of the windows names the folder when the app runs from source or when a second installed copy is known. **Global settings** always says which copy is running.
