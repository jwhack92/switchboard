# A day with many sessions

How to work with 10 to 20 sessions in three windows. All keys are in Help (`Ctrl+Shift+H`). On a Mac, use `Cmd` for `Ctrl`.

## Set up once

- In **Global settings**, turn on **Notify when a session needs you**. It is off at first.
- Sessions that run, are pinned, need you or are not read yet stand under their folder. The old ones are behind **Older** at the end of the list. A folder in which nothing runs shows its newest ones under its name when you click it.
- Drag the folders into the order you want. It stays.
- If you think of your work by what waits rather than by folder, choose **State** under **Group and order** in the **View** menu above the list. Each window has its own choice.
- Drag a folder onto another one to put both under one name, for a product in several repositories. Folded, the group still says what runs and what needs you.
- Open two more windows with `Ctrl+Shift+N` and give each a purpose, for example one project each. Each running session is in one window. Its handle, at the left of the row, moves it: drag it onto another window, or right-click it for a list of the windows.

A window is named after the session it shows, so the taskbar and the window list tell them apart.

## Start the day

A bar offers to reopen the sessions of the last run, in the windows they were in. Press **Reopen**. To skip the question, set **Reopen last sessions at startup** to **Automatically**.

Do you open the same sessions every morning? Open them once, choose **Start sets**, **Save as a set…** beside the **+**, and start them from there with one click.

Pin the sessions you come back to all day with **Pin** in the menu of their row. They stay in the list when they do not run, and **View** above the list can show only them. **Color**, under **More** in the menu of a pinned one, tells them apart at a glance.

**Details** in the menu of a row, or behind **…** in the terminal header, says what you asked the session last, what it said, and what it does now and for how long. So you see what it is about and whether it is stuck, without opening it. When it says that all tests pass, **Last tests** there has the last ones it ran, how they ended and how many files changed after them. It also has its branch, its agents and its session ID, which you can select and copy. It also says which folder it works in, when that is not the one it stands under, and how much memory its processes use.

## Go to a session

- `Ctrl+Shift+P` opens the quick switcher. Type part of a name, folder or project and press `Enter`. If another window shows the session, that window comes to the front.
- A click in the list is different: it brings the session into the window you are in.
- `Ctrl+Shift+[` and `Ctrl+Shift+]` go through the sessions open in this window. `Ctrl+Shift+G` shows all of them at once.
- The side buttons of the mouse go back to what you looked at before, and forward again.

If a name does not have your word, a session where it was said may: those stand at the end of the list, with the line.

Names help more than anything else here. Choose **Rename…** in the menu of a row: the session stays where it is. Or type **Rename this session** in the quick switcher.

## Work that goes on in a new session

After `/clear` or **Continue in new session** the list still has one row for the work: the newest session, with a small number for its parts. Choose **Details** in its menu, or **All parts** under **More** there, to see the parts and read one. The message history of a part says at its beginning which session it goes on from, and **Show** puts that one above it.

Pinning and archiving the row is for the whole work. An earlier part has a row of its own while it runs, asks, is not read or is set aside, or when it is pinned and the newest is not. Such a part is not archived with the row of the newest. A fork always has its own row. To see every session, turn off **One row for work that goes on in a new session** under **Group and order** in the **View** menu.

## Answer what waits

You do not have to look through the windows for questions:

- The status bar shows how many sessions wait, in all windows. A click on the count, or `Ctrl+Shift+A`, opens **Needs you**: each question with its choices as buttons, the longest wait first. With the keyboard, `1` goes to the first choice and `Enter` sends it.
- `Ctrl+Shift+J` goes to the next session that needs you.
- A session that waits says **needs you** in its row until you answer.
- One with text at its prompt that you never sent says **not sent**.
- To answer without leaving another program, set **Key for a small answer window** in **Global settings**. [More about it](what-needs-you.md#while-you-are-in-another-program)

If a question can wait, choose **Set aside…** in the menu of its row and until when. The session leaves the counts and comes back at that time, or sooner when it asks something new.

Did a message go to the wrong session? Right-click there: **Take my last message to**. [More about it](writing-to-sessions.md#a-message-went-to-the-wrong-session)

If one session is too loud, choose **Mute** under **More** in the menu of its row: no voice and no notifications from it.

## Let one go on with the work of another

Right-click in the terminal of the one that planned: **Take its last answer to** gives the plan to the one that builds, or to a new session. **Have it reviewed by…**, in **Changed files**, gives what one changed to another for a review. Nothing is sent until you press `Enter`. [More about it](writing-to-sessions.md#give-an-answer-to-another-session)

## Tell all of them something

Before a break or a restart, `Ctrl+Shift+Y` opens **Message all sessions**: write once, untick the sessions it is not for, and send. **All sessions** unticks or ticks all of them at once. **Hand off and stop** and **Continue without questions** are ready to use. A session that asks something, or has a line half written, gets the message when that is over; **✉ 2 waiting** over the list says how many still wait. One that is set aside gets it like the others.

## Look at what was changed

When a turn has changed files, the terminal header says how many. A click lists them, and **Review** opens their diffs. **Changed files** in the header has everything the session changed or read, and the header says so when another running session changed one of the same files in the last hour.

Before a commit, click the **Changes** icon over the list: it has every folder with files that are not committed, and beside each file the session that changed it. **By session** behind **⋯** groups the files of a folder by session. `R` marks a file as reviewed. [More about it](reviewing-changes.md)

### Two sessions in the same file

When two running sessions changed the same file in the last hour, its name stands in the row of each, and the line above the list counts them: **4 share files**. A click there goes to the next one. **Details** says who the others are, and a click on a name there goes to that session. A file that a shell command changed is not seen.

## Let work start by itself

**New scheduled task…**, under **More** in the menu of a folder, makes a scheduled task: a saved prompt that starts a session at set times. Type **Scheduled tasks and their last runs** in the quick switcher in the morning to see what finished, what waits for you and what was missed. [More about it](schedules.md)

## When the computer gets slow

The status bar shows the memory of all sessions together. **Processes** beside it lists them, the heaviest first, and **Stop** ends one. Its conversation stays, and a click on its row resumes it later.

On Windows the windows of the app and Claude Code itself have a higher priority than the tests, builds and searches that sessions and their agents start. So typing waits less when every core is busy.

## End the day

What an answer leaves open goes to the todos of the project: select it, right-click, **Keep in**. [More about it](writing-to-sessions.md#keep-a-decision-or-what-is-left-for-tomorrow)

**Processes** in the status bar shows for each running session of all windows what is **Still open**: whether it works or waits for you, how many files it changed that are not committed, and its open tasks. Rest the pointer on an entry for the names of the files. **Stop** beside it ends the session, at once when it rests at an empty prompt and nothing of it goes on or waits; **Undo** in its place starts it again.

**Files not committed of ended sessions**, below that list, does the same for the sessions of the last seven days that do not run any more, in the evening or the next morning. **Show** opens the work of one. Nothing is read before you press it. A session whose folder is gone, or on a drive that does not answer, is counted as not known. And runs of `claude -p` are left out.

**Nothing found** is not a promise: files that a shell command changed and commits that are not pushed are not looked at. **Work of this session**, under **…** at the end of the terminal header, has more about one session.

## Close a window, or quit

Closing one of several windows ends nothing: its sessions run on, and **Open the closed window again** in the quick switcher brings them back.

Quitting ends every session. So does closing the last window on Windows and Linux. If something would be lost, one question names it first; **Cancel** goes back. **Ask before quitting** in **Global settings** turns the question off.

To let them go on instead, turn on **Keep sessions running when Switchboard closes** in **Global settings**: then the question offers **Close, sessions go on**, and the next start has them again. [What to know first](keep-running.md)

| After a restart, with that setting off | |
|---|---|
| Comes back when you reopen it | the Claude sessions with their conversations, in their windows; a plain terminal with a name, a pin or a color, as a new shell in its folder |
| Is there as before | names, pins, archived and muted sessions, projects, scheduled tasks and their last runs, saved prompts, settings |
| Is gone | a turn that was under way, plain terminals without a name, a pin or a color, running tasks, text that was not saved, the marks of reviewed files, the grid view |

A session in the background service of Claude Code goes on without Switchboard. [What the app does with it](keep-running.md#the-background-sessions-of-claude-code)
