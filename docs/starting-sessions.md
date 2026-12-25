# Starting, resuming and ending sessions

## Start one with its first message

`Ctrl+Shift+B`, **New session with a first message…** beside the **+**, or the field on the page without a session: type what the session is to do and press `Enter`.

- The folder beside the field is the one you started in last. Type a few letters there to find another.
- It starts with the settings that **+** uses.
- `Ctrl+Enter` starts it in the background and leaves the view as it is. `Alt+Enter` starts it with the text at its prompt, not sent. `Shift+Enter` makes a new line.
- A pasted picture becomes a file, and its path is in the text. `@` lists files, `/` commands.
- The text stays until a session has started with it, also when you close the window or the computer goes off.

## Start one with options

**+** on a folder, or **New session in a folder…** beside the **+** above the list, starts Claude, Claude with options, Claude with a saved prompt, several attempts at one task, a cloud session, or a plain terminal.

**Claude with options…** sets the permission mode, worktree, Chrome, model, effort, allowed tools, additional system prompt, additional folders and a pre-launch command. In a folder that is not in a git repository a session starts without the worktree, and the status bar says so. With a `WorktreeCreate` hook in the settings of Claude Code it keeps the worktree.

Defaults for some of these are in **Global settings**, and for one folder in **Folder settings…**, under **More** in its menu.

**Shell** in **Global settings** sets the shell for plain terminals, shell tasks and pre-launch commands. On macOS and Linux, Claude starts in it too. On Windows, `claude.exe` starts without a shell unless there is a pre-launch command. With Windows PowerShell 5.1 chosen, that command runs in Git Bash if you have it.

## Start several at once

- **The same ones every day** — Save the sessions that are open as a set with a name, and start all of them with one click: **Start sets**, beside the **+**, or the quick switcher. What runs already is only shown. Plain terminals are not part of a set. **Start a set with the app** in **Global settings** does it at every start.
- **Several tries at one task** — [Several attempts](reviewing-changes.md#several-attempts-at-one-task) gives two to four sessions the same text, each in a worktree of its own.
- **At set times** — [Scheduled tasks](schedules.md) start sessions by themselves.

## Go on with an old one

A click on a session that does not run resumes it. What you chose for it in the start dialog, such as the permission mode, the model or more folders, is used again. **Started with**, under **More** in its menu, shows it, and **Resume with options…** changes it. Everything you did not choose follows the settings. **Resume with options…** has the same fields as **Claude with options…**, without the worktree.

A session that failed while you were elsewhere is different: the first click shows what it printed, and the next one starts it again.

**New session with its first message…**, under **More** in the menu of a session, is for doing the same again: it opens the field for a new session with that message and its folder. Change what is different this time, then press `Enter`. It starts with the settings that **+** uses, and pictures do not come along.

**Fork**, under **More** in the menu of a session, starts a new session that continues from the old one. The old one stays as it is.

### When it goes the wrong way

`Esc` in the session stops what Claude is doing, and `Esc` twice at an empty prompt lists your messages, to go back to before one and say it differently. **Stop** ends the whole session; while it works, its question also offers **Only this turn**, which is that `Esc`. It is sent only while the session still works: when the turn is over by then, the session asks something, or it is in another window, nothing is sent, and a line in the status bar says so.

A session that rests at an empty prompt in this window is stopped without a question, for its conversation stays: **Undo** in the status bar starts it again. One that works, asks, has text at its prompt or is in another window is asked about first.

A question about something that cannot be undone, such as the stop of a session that works, starts on **Cancel**, so `Enter` alone changes nothing. `Tab` goes to its other buttons.

### When the context is full

The terminal header shows how full the context of a session is, “Context 249K · compacts at 368K” for example: that is where the session makes its context smaller by itself, as it did before or as its settings say. Where that is not known it is the window of the model, “249K of 1M”. Rest the pointer on it to see when a handoff is due. **Hand off** asks the session to write down what the next one has to know, and **Continue in new session** starts one that reads it, with the options, the labels and the pin of the old one.

This needs a hook for Claude Code, `ctx-handoff`, which is not part of this repository. Its limits are in **Folder settings**. Near the limit **Hand off** is a button in the header; before that, and while the session works, it is behind **…** there. **Auto handoff**, also there, says whether the hook may ask this session by itself.

**Ultracode**, behind **…** too, types `/effort ultracode` for you, or turns that off. While it is on, the header says so. Both need the hook `ctx-handoff`: without it they are not there.

**Details** in the menu of a session that does not run says how full its context was at the end, also without that hook.

## Cloud sessions

**New cloud session…**, in the menu beside the **+** above the session list and behind the **+** of a folder, starts a [cloud session of Claude Code](https://code.claude.com/docs/en/claude-code-on-the-web) with your text, on the repository of that folder. If Claude Code cannot get the repository from GitHub, it uploads it from your computer, with changes to tracked files that are not committed.

**Cloud sessions**, under **More** in the View menu or in the quick switcher, lists those the app knows: started or attached to here, added by a link, or reported in a session by a tool of Claude Code. Claude Code has no command that lists all of them with their state; a button opens claude.ai/code, where they are.

- **Attach** shows one in a terminal here. Claude Code offers that only to some accounts, and says so in the terminal.
- **Take it over here…** goes on with a copy of the conversation in a new session on your computer. The folder has to be a clone of the same repository, without uncommitted changes.
- **Remove from this list** leaves the session itself alone.

This needs Claude Code signed in with a claude.ai account.

## Quit, and start the app again

When quitting would stop a session that works or waits for your answer, a terminal with a running program or a task, or would lose text that is not saved, one question names them first. **Ask before quitting** in **Global settings** turns it off.

After a restart a bar offers to reopen the Claude sessions of the last run, in the windows they were in. **Reopen last sessions at startup** in **Global settings** makes this automatic or turns it off. A plain terminal comes back when you gave it a name, a pin or a color: as a new shell in its folder. What ran in it does not.

To let sessions go on while Switchboard is closed instead, turn on **Keep sessions running when Switchboard closes** in **Global settings**. It is off at first. [What to know first](keep-running.md)

## Keep or delete old ones

Claude Code deletes a transcript that nobody has used for 30 days (its setting `cleanupPeriodDays`). Switchboard copies pinned sessions, and those with **Keep a copy** under **More** in their menu, before that. When the original is gone the row stays: a click reads the copy, and **Put back** gives it to Claude Code again. **Global settings**, **Sessions**, says what is set and how much space the copies may use.

All copies together may use 2 GB at first; the setting takes 0.5 to 50 GB. Over that the copies of the sessions used longest ago are deleted until it is enough, and a line in the status bar says how many and how much, at most once an hour. The first time this is due after an older version, which deleted none, the line only says that the next start will. The sessions themselves stay. Never deleted for this are the copies of pinned sessions, of open ones, and the last copy of a session that Claude Code has deleted. When only those are left, nothing goes, and a new copy that does not fit is not made: the status bar, the settings and the card beside the row say so. 0 makes no new copies and leaves the ones there are.

**Delete for good…** in the menu of an archived session moves its conversation to the recycle bin. Your project files stay. To delete many, use [Tidy up sessions](finding-sessions.md#tidy-up-many-old-sessions).
